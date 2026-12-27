import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Building2,
  Calendar,
  Eye,
  FileCheck2,
  FileText,
  PackageCheck,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShoppingCart,
  Trash2,
  UserCheck,
  Warehouse,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';
import { getTodayIsoDate, requestCrmCustomerFocus } from '../../lib/crmModule.ts';
import {
  evaluateWarehouseOrderFulfillment,
  InventoryTransactionRecord,
  ProductRecord,
  WarehouseRecord,
  WarehouseStockRecord,
} from '../../lib/inventoryModule.ts';
import {
  canTransitionOrderStatus,
  computeOrderDraftTotals,
  computeOrderPaymentSummary,
  computeSalesOrderOverviewMetrics,
  filterAndSortOrders,
  ORDER_STATUS_FLOW,
  OrderDateRangeFilter,
  OrderDraftLineInput,
  OrderPaymentFilter,
  OrderPaymentStatus,
  OrderSortKey,
  parseOrderStatusHistory,
  resolveSalesOrdersPermissions,
  validateSalesOrderDraft,
} from '../../lib/salesOrdersModule.ts';
import { BadgeTone, computePaginationState } from '../../lib/uiComponents.ts';
import {
  AlertBanner,
  Button,
  Card,
  Drawer,
  EmptyState,
  ErrorState,
  Input,
  KpiCard,
  Modal,
  Select,
  SkeletonLoader,
  StatusBadge,
  TablePagination,
  Textarea,
  ToastNotification,
} from '../ui/index.ts';

const PAGE_SIZE = 10;

export interface SalesOrdersModuleViewProps {
  initialBuilderOpen?: boolean;
  initialOrderStatus?: 'draft' | 'confirmed';
  initialLines?: OrderDraftLineInput[];
  initialSelectedWarehouseId?: string;
  initialDetailOrderId?: number | null;
  initialDetailWarehouseId?: string;
}

function getOrderStatusTone(status: string): BadgeTone {
  const s = String(status || '').toLowerCase();
  if (s === 'completed' || s === 'fulfilled') return 'success';
  if (s === 'confirmed') return 'info';
  if (s === 'processing') return 'warning';
  if (s === 'cancelled') return 'error';
  return 'neutral';
}

function getPaymentStatusTone(status: OrderPaymentStatus): BadgeTone {
  if (status === 'paid') return 'success';
  if (status === 'overdue') return 'error';
  if (status === 'partially_paid') return 'warning';
  if (status === 'unpaid') return 'info';
  return 'neutral';
}

function formatPaymentStatusLabel(status: OrderPaymentStatus): string {
  if (status === 'paid') return 'Paid';
  if (status === 'partially_paid') return 'Partial';
  if (status === 'overdue') return 'Overdue';
  if (status === 'unpaid') return 'Unpaid';
  if (status === 'cancelled') return 'Cancelled';
  return 'Unbilled';
}

function formatOrderTimestamp(value: unknown): string {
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

export const SalesOrdersModuleView: React.FC<SalesOrdersModuleViewProps> = ({
  initialBuilderOpen = false,
  initialOrderStatus = 'confirmed',
  initialLines,
  initialSelectedWarehouseId = '',
  initialDetailOrderId = null,
  initialDetailWarehouseId = '',
}) => {
  const {
    bundle,
    loading,
    error,
    refreshWorkspace,
    activeOrg,
    effectiveRole,
    userProfile,
    apiRequest,
    formatCurrency,
    setActiveModule,
  } = useWorkspace();

  const permissions = useMemo(
    () =>
      resolveSalesOrdersPermissions(bundle, effectiveRole, {
        isSuperAdmin: Boolean(userProfile?.isSuperAdmin),
      }),
    [bundle, effectiveRole, userProfile?.isSuperAdmin]
  );

  const canViewOrders = permissions.canView;
  const canCreate = permissions.canCreate;
  const canEdit = permissions.canEdit;
  const canViewCrm = permissions.canViewCrm;
  const canViewInventory = permissions.canViewInventory;
  const canViewBilling = permissions.canViewBilling;
  const canCreateInvoice = permissions.canCreateInvoice;

  const orgTimezone = bundle?.organization?.timezone || activeOrg?.timezone || 'UTC';
  const orgTodayIso = getTodayIsoDate(Date.now(), orgTimezone);

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [paymentFilter, setPaymentFilter] = useState<OrderPaymentFilter>('all');
  const [dateRangeFilter, setDateRangeFilter] = useState<OrderDateRangeFilter>('all');
  const [sortBy, setSortBy] = useState<OrderSortKey>('newest');
  const [currentPage, setCurrentPage] = useState(1);
  const [syncing, setSyncing] = useState(false);

  const [builderOpen, setBuilderOpen] = useState(initialBuilderOpen);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [customerName, setCustomerName] = useState('');
  const [initialStatus, setInitialStatus] = useState<'draft' | 'confirmed'>(initialOrderStatus);
  const [selectedWarehouseId, setSelectedWarehouseId] = useState<string>(initialSelectedWarehouseId);
  const [orderNotes, setOrderNotes] = useState('');
  const [lines, setLines] = useState<OrderDraftLineInput[]>(
    initialLines && initialLines.length > 0
      ? initialLines
      : [
          {
            productId: '',
            sku: 'SKU-100',
            productName: 'Enterprise License Pack',
            quantity: 1,
            unitPrice: '1200',
            discountAmount: '0',
            taxRate: String(activeOrg?.defaultTaxRate || '18'),
          },
        ]
  );

  const [submitting, setSubmitting] = useState(false);
  const [invoicingOrderId, setInvoicingOrderId] = useState<number | null>(null);
  const [transitioningStatus, setTransitioningStatus] = useState<string | null>(null);
  const [builderError, setBuilderError] = useState<string | null>(null);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [toast, setToast] = useState<{
    tone: 'success' | 'error' | 'info' | 'warning';
    message: string;
  } | null>(null);

  const [detailOrderId, setDetailOrderId] = useState<number | null>(initialDetailOrderId);
  const [detailOrderSnapshot, setDetailOrderSnapshot] = useState<any | null>(() =>
    initialDetailOrderId !== null && initialDetailOrderId !== undefined
      ? (bundle?.orders || []).find((o: any) => o.id === initialDetailOrderId) || null
      : null
  );
  const [detailWarehouseId, setDetailWarehouseId] = useState<string>(initialDetailWarehouseId);
  const [transitionNote, setTransitionNote] = useState('');
  const [confirmCancelOrderId, setConfirmCancelOrderId] = useState<number | null>(null);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const orders = bundle?.orders || [];
  const orderItems = bundle?.orderItems || [];
  const invoices = bundle?.invoices || [];
  const quotations = bundle?.quotations || [];
  const customers = (bundle?.customers || []).filter((c: any) => !c.isArchived);
  const products = (bundle?.products || []) as ProductRecord[];
  const activeProducts = products.filter((p) => !p.isArchived);
  const warehouses = (bundle?.warehouses || []) as WarehouseRecord[];
  const activeWarehouses = warehouses.filter((w) => w.status === 'active');
  const warehouseStock = (bundle?.warehouseStock || []) as WarehouseStockRecord[];
  const inventoryTransactions = (bundle?.inventoryTransactions ||
    []) as InventoryTransactionRecord[];
  const allowNegativeStock = Boolean(activeOrg?.allowNegativeStock);

  const detailOrder = useMemo(() => {
    if (detailOrderId === null) return null;
    return orders.find((o: any) => o.id === detailOrderId) || detailOrderSnapshot || null;
  }, [detailOrderId, orders, detailOrderSnapshot]);

  const metrics = useMemo(
    () => computeSalesOrderOverviewMetrics(orders, invoices, Date.now(), orgTimezone),
    [orders, invoices, orgTimezone]
  );

  const filteredOrders = useMemo(
    () =>
      filterAndSortOrders(orders, {
        statusFilter,
        paymentFilter,
        dateRangeFilter,
        searchQuery,
        sortBy,
        todayIso: orgTodayIso,
        timeZone: orgTimezone,
        orderItems,
        invoices,
      }),
    [
      orders,
      statusFilter,
      paymentFilter,
      dateRangeFilter,
      searchQuery,
      sortBy,
      orgTodayIso,
      orgTimezone,
      orderItems,
      invoices,
    ]
  );

  const pagination = useMemo(
    () =>
      computePaginationState({
        totalItems: filteredOrders.length,
        currentPage,
        pageSize: PAGE_SIZE,
      }),
    [filteredOrders.length, currentPage]
  );

  const paginatedOrders = useMemo(
    () => filteredOrders.slice(pagination.startIndex, pagination.endIndex),
    [filteredOrders, pagination.startIndex, pagination.endIndex]
  );

  const liveDraftTotals = useMemo(() => computeOrderDraftTotals(lines), [lines]);

  const builderFulfillmentCheck = useMemo(
    () =>
      evaluateWarehouseOrderFulfillment(
        lines,
        selectedWarehouseId,
        warehouses,
        warehouseStock,
        products,
        allowNegativeStock
      ),
    [lines, selectedWarehouseId, warehouses, warehouseStock, products, allowNegativeStock]
  );

  const getOrderLines = (orderId: number) =>
    orderItems.filter((item: any) => Number(item.orderId) === Number(orderId));

  const detailFulfillmentCheck = useMemo(() => {
    if (!detailOrder) return null;
    return evaluateWarehouseOrderFulfillment(
      getOrderLines(detailOrder.id),
      detailWarehouseId,
      warehouses,
      warehouseStock,
      products,
      allowNegativeStock
    );
  }, [
    detailOrder,
    detailWarehouseId,
    orderItems,
    warehouses,
    warehouseStock,
    products,
    allowNegativeStock,
  ]);

  const recordedDetailWarehouse = useMemo(() => {
    if (!detailOrder?.stockDeducted) return null;
    const outTx = inventoryTransactions.find(
      (tx) =>
        tx.referenceType === 'sales_order' &&
        String(tx.referenceId) === String(detailOrder.id) &&
        tx.type === 'out' &&
        tx.warehouseId
    );
    if (!outTx?.warehouseId) return null;
    return warehouses.find((w) => w.id === outTx.warehouseId) || null;
  }, [detailOrder, inventoryTransactions, warehouses]);

  const detailCustomer = useMemo(() => {
    if (!detailOrder?.customerId || !canViewCrm) return null;
    return (
      (bundle?.customers || []).find(
        (c: any) => Number(c.id) === Number(detailOrder.customerId)
      ) || null
    );
  }, [detailOrder, bundle?.customers, canViewCrm]);

  const detailPaymentSummary = useMemo(
    () => (detailOrder ? computeOrderPaymentSummary(detailOrder, invoices, orgTodayIso) : null),
    [detailOrder, invoices, orgTodayIso]
  );

  const detailLinkedQuotation = useMemo(() => {
    if (!detailOrder) return null;
    return (
      quotations.find((q: any) => Number(q.convertedOrderId) === Number(detailOrder.id)) ||
      null
    );
  }, [detailOrder, quotations]);

  const selectedBuilderCustomer = useMemo(() => {
    if (!selectedCustomerId) return null;
    return customers.find((c: any) => String(c.id) === selectedCustomerId) || null;
  }, [customers, selectedCustomerId]);

  const handleSyncOrders = async () => {
    setSyncing(true);
    try {
      await refreshWorkspace();
      setToast({ tone: 'info', message: 'Sales orders synced with workspace database.' });
    } catch (err: any) {
      setToast({ tone: 'error', message: err?.message || 'Unable to sync sales orders.' });
    } finally {
      setSyncing(false);
    }
  };

  const openOrderBuilder = () => {
    const firstCustomer = customers[0];
    const firstProduct = activeProducts[0];
    setSelectedCustomerId(firstCustomer ? String(firstCustomer.id) : '');
    setCustomerName(firstCustomer ? firstCustomer.name : '');
    setInitialStatus('confirmed');
    setSelectedWarehouseId('');
    setOrderNotes('');
    setLines([
      {
        productId: firstProduct ? String(firstProduct.id) : '',
        sku: firstProduct ? firstProduct.sku : 'SRV-001',
        productName: firstProduct ? firstProduct.name : 'Commercial Service Package',
        quantity: 1,
        unitPrice: firstProduct ? String(firstProduct.unitPrice) : '950.00',
        discountAmount: '0',
        taxRate: String(activeOrg?.defaultTaxRate || '18'),
      },
    ]);
    setBuilderError(null);
    setBuilderOpen(true);
  };

  const handleSelectCustomer = (custId: string) => {
    setSelectedCustomerId(custId);
    const found = customers.find((c: any) => String(c.id) === custId);
    if (found) {
      setCustomerName(found.name);
    }
  };

  const handleProductPick = (index: number, prodId: string) => {
    const prod = products.find((p: any) => String(p.id) === prodId);
    setLines((prev) =>
      prev.map((row, idx) => {
        if (idx !== index) return row;
        if (!prod) {
          return { ...row, productId: '' };
        }
        return {
          ...row,
          productId: String(prod.id),
          sku: prod.sku || '',
          productName: prod.name || '',
          unitPrice: String(prod.unitPrice || '0'),
          taxRate: String(prod.taxRate ?? row.taxRate ?? activeOrg?.defaultTaxRate ?? '18'),
        };
      })
    );
  };

  const addLineRow = () => {
    setLines((prev) => [
      ...prev,
      {
        productId: '',
        sku: '',
        productName: '',
        quantity: 1,
        unitPrice: '0',
        discountAmount: '0',
        taxRate: String(activeOrg?.defaultTaxRate || '18'),
      },
    ]);
  };

  const removeLineRow = (index: number) => {
    if (lines.length <= 1) return;
    setLines((prev) => prev.filter((_, i) => i !== index));
  };

  const handleCreateOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setBuilderError(null);

    const draftValidation = validateSalesOrderDraft({ customerName, lines });
    if (!draftValidation.isValid) {
      setBuilderError(draftValidation.error || 'Please review your sales order details.');
      return;
    }

    if (
      initialStatus === 'confirmed' &&
      builderFulfillmentCheck.hasCatalogProducts &&
      !builderFulfillmentCheck.eligible
    ) {
      setBuilderError(
        builderFulfillmentCheck.error ||
          'Select an active fulfillment warehouse with sufficient stock.'
      );
      return;
    }

    setSubmitting(true);
    try {
      const payload: Record<string, any> = {
        customerId: selectedCustomerId ? Number(selectedCustomerId) : null,
        customerName: customerName.trim(),
        status: initialStatus,
        notes: orderNotes.trim(),
        taxRate: Number(activeOrg?.defaultTaxRate || 18),
        items: lines.map((l) => ({
          productId: l.productId ? Number(l.productId) : null,
          sku: l.sku.trim(),
          productName: l.productName.trim(),
          quantity: Number(l.quantity),
          unitPrice: Number(l.unitPrice),
          discountAmount: Number(l.discountAmount || 0),
          taxRate: Number(l.taxRate || 0),
        })),
      };
      if (initialStatus === 'confirmed' && selectedWarehouseId) {
        payload.warehouseId = Number(selectedWarehouseId);
      }
      const res = await apiRequest('/orders', {
        method: 'POST',
        body: payload,
      });
      setToast({
        tone: 'success',
        message: `Created Sales Order ${res.order?.orderNumber} (${formatCurrency(res.order?.totalAmount)}).`,
      });
      setBuilderOpen(false);
    } catch (err: any) {
      setBuilderError(err.message || 'Failed to create sales order.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleOrderStatusTransition = async (orderId: number, nextStatus: string) => {
    setDetailError(null);
    const targetOrder =
      detailOrder?.id === orderId
        ? detailOrder
        : orders.find((o: any) => o.id === orderId);
    const targetLines = getOrderLines(orderId);
    const transitioningToDeducted =
      ['confirmed', 'processing', 'completed'].includes(nextStatus) &&
      !Boolean(targetOrder?.stockDeducted);

    if (transitioningToDeducted) {
      const check = evaluateWarehouseOrderFulfillment(
        targetLines,
        detailWarehouseId,
        warehouses,
        warehouseStock,
        products,
        allowNegativeStock
      );
      if (check.hasCatalogProducts && !check.eligible) {
        setDetailError(
          check.error || 'Select an active fulfillment warehouse with sufficient stock.'
        );
        return;
      }
    }

    setTransitioningStatus(nextStatus);
    try {
      const body: Record<string, any> = {
        status: nextStatus,
        note:
          transitionNote.trim() || `Status transitioned to ${nextStatus.toUpperCase()}`,
      };
      if (transitioningToDeducted && detailWarehouseId) {
        body.warehouseId = Number(detailWarehouseId);
      }
      const res = await apiRequest(`/orders/${orderId}/status`, {
        method: 'PATCH',
        body,
      });
      setToast({
        tone: 'success',
        message: `Order ${res.order?.orderNumber} transitioned to ${nextStatus.toUpperCase()}.`,
      });
      setConfirmCancelOrderId(null);
      setTransitionNote('');
      if (detailOrderId === orderId && res.order) {
        setDetailOrderSnapshot(res.order);
        setDetailWarehouseId('');
      }
    } catch (err: any) {
      setDetailError(err.message || 'Failed to update order status.');
    } finally {
      setTransitioningStatus(null);
    }
  };

  const handleGenerateInvoiceFromOrder = async (order: any) => {
    if (!canCreateInvoice || invoicingOrderId !== null) return;
    setDetailError(null);
    setInvoicingOrderId(order.id);
    try {
      const res = await apiRequest('/invoices', {
        method: 'POST',
        body: {
          orderId: order.id,
          customerId: order.customerId,
          clientName: order.customerName,
          status: 'issued',
        },
      });
      setToast({
        tone: 'success',
        message: `Generated Invoice ${res.invoice?.invoiceNumber} from Order ${order.orderNumber}.`,
      });
    } catch (err: any) {
      setToast({
        tone: 'error',
        message: err.message || 'Failed to generate invoice from order.',
      });
    } finally {
      setInvoicingOrderId(null);
    }
  };

  const openOrderDetail = (ord: any) => {
    setDetailOrderId(ord.id);
    setDetailOrderSnapshot(ord);
    setDetailWarehouseId('');
    setTransitionNote('');
    setConfirmCancelOrderId(null);
    setDetailError(null);
  };

  const closeOrderDetail = () => {
    setDetailOrderId(null);
    setDetailOrderSnapshot(null);
    setDetailWarehouseId('');
    setTransitionNote('');
    setConfirmCancelOrderId(null);
    setDetailError(null);
  };

  const resetFilters = () => {
    setSearchQuery('');
    setStatusFilter('all');
    setPaymentFilter('all');
    setDateRangeFilter('all');
    setCurrentPage(1);
  };

  if (loading && !bundle) {
    return (
      <div className="space-y-6" aria-busy="true" aria-label="Loading Sales Orders">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="h-28 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 animate-pulse"
            >
              <div className="h-3 w-24 bg-slate-200 dark:bg-slate-800 rounded mb-4" />
              <div className="h-6 w-28 bg-slate-200 dark:bg-slate-800 rounded" />
            </div>
          ))}
        </div>
        <SkeletonLoader rows={6} />
      </div>
    );
  }

  if (error && !bundle) {
    return (
      <ErrorState
        title="Unable to load Sales & Orders"
        message={error}
        onRetry={() => refreshWorkspace()}
      />
    );
  }

  if (bundle && !canViewOrders) {
    return (
      <ErrorState
        title="Sales & Orders Access Restricted"
        message={`Your active role (${effectiveRole.toUpperCase()}) does not have permission to view Sales & Orders.`}
      />
    );
  }

  const hasActiveFilters =
    Boolean(searchQuery.trim()) ||
    statusFilter !== 'all' ||
    paymentFilter !== 'all' ||
    dateRangeFilter !== 'all';

  return (
    <div className="space-y-6">
      {toast && (
        <ToastNotification
          tone={toast.tone}
          message={toast.message}
          onClose={() => setToast(null)}
        />
      )}

      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div className="min-w-0">
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Sales &amp; Orders
          </h1>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-2xl">
            Manage multi-line customer orders for{' '}
            <span className="font-medium text-slate-800 dark:text-slate-200">
              {bundle?.organization?.name || activeOrg?.name || 'your workspace'}
            </span>
            , verify warehouse stock allocation, track billing status, and issue invoices.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            variant="outline"
            size="sm"
            onClick={handleSyncOrders}
            loading={syncing}
            leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
            className="whitespace-nowrap shrink-0"
          >
            Sync Orders
          </Button>
          {canViewCrm && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setActiveModule('crm')}
              rightIcon={<ArrowUpRight className="w-3.5 h-3.5" />}
              className="whitespace-nowrap shrink-0"
            >
              CRM
            </Button>
          )}
          {canViewBilling && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setActiveModule('quotations-invoices')}
              rightIcon={<ArrowUpRight className="w-3.5 h-3.5" />}
              className="whitespace-nowrap shrink-0"
            >
              Invoices
            </Button>
          )}
          {canCreate && (
            <Button
              variant="primary"
              size="sm"
              onClick={openOrderBuilder}
              leftIcon={<Plus className="w-4 h-4" />}
              className="whitespace-nowrap shrink-0"
            >
              New Sales Order
            </Button>
          )}
        </div>
      </div>

      {!canCreate && !canEdit && (
        <AlertBanner tone="info" title="Read-only sales view">
          Your active role ({effectiveRole.toUpperCase()}) can review orders and fulfillment logs, while creating or updating orders is restricted.
        </AlertBanner>
      )}

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <KpiCard
          label="Total Sales Orders"
          value={metrics.totalCount}
          subtext={`${metrics.ordersTodayCount} today · ${metrics.draftCount} draft · ${metrics.cancelledCount} cancelled`}
          badge={
            metrics.ordersTodayCount > 0 ? (
              <StatusBadge tone="info">{metrics.ordersTodayCount} today</StatusBadge>
            ) : undefined
          }
          icon={<ShoppingCart className="w-4 h-4 text-violet-600 dark:text-violet-400" />}
          onClick={() => {
            resetFilters();
          }}
        />

        <KpiCard
          label="Confirmed & Active Queue"
          value={metrics.confirmedCount + metrics.processingCount}
          subtext={`${metrics.confirmedCount} confirmed · ${metrics.processingCount} processing · ${metrics.completedCount} completed`}
          icon={<PackageCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />}
          onClick={() => {
            setStatusFilter(statusFilter === 'confirmed' ? 'all' : 'confirmed');
            setCurrentPage(1);
          }}
        />

        <KpiCard
          label="Total Order Value"
          value={formatCurrency(metrics.totalOrderValue)}
          subtext={`${metrics.completedCount} completed (${formatCurrency(metrics.completedOrderValue)}) · excl. cancelled`}
          icon={<ArrowUpRight className="w-4 h-4 text-violet-600 dark:text-violet-400" />}
          onClick={() => {
            setStatusFilter(statusFilter === 'completed' ? 'all' : 'completed');
            setCurrentPage(1);
          }}
        />

        <KpiCard
          label="Outstanding Order Amount"
          value={formatCurrency(metrics.outstandingOrderAmount)}
          subtext={`${metrics.unbilledCount} unbilled · ${metrics.unpaidInvoiceOrdersCount} pending invoice`}
          badge={
            metrics.overdueInvoiceOrdersCount > 0 ? (
              <StatusBadge tone="error">
                {metrics.overdueInvoiceOrdersCount} overdue
              </StatusBadge>
            ) : undefined
          }
          icon={<FileText className="w-4 h-4 text-slate-500 dark:text-slate-400" />}
          onClick={() => {
            setPaymentFilter(paymentFilter === 'outstanding' ? 'all' : 'outstanding');
            setCurrentPage(1);
          }}
        />
      </div>

      {/* Filters & Orders Table Card */}
      <Card padded={false} className="overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
          {/* Status Filter Strip */}
          <div
            className="flex items-center gap-1.5 overflow-x-auto pb-1"
            role="group"
            aria-label="Filter sales orders by status"
          >
            <Button
              variant={statusFilter === 'all' ? 'primary' : 'secondary'}
              size="sm"
              onClick={() => {
                setStatusFilter('all');
                setCurrentPage(1);
              }}
              className="whitespace-nowrap shrink-0"
            >
              All ({orders.length})
            </Button>
            {ORDER_STATUS_FLOW.map((st) => {
              const count =
                st === 'draft'
                  ? metrics.draftCount
                  : st === 'confirmed'
                  ? metrics.confirmedCount
                  : st === 'processing'
                  ? metrics.processingCount
                  : st === 'completed'
                  ? metrics.completedCount
                  : metrics.cancelledCount;
              return (
                <Button
                  key={st}
                  variant={statusFilter === st ? 'primary' : 'outline'}
                  size="sm"
                  onClick={() => {
                    setStatusFilter(st);
                    setCurrentPage(1);
                  }}
                  className="whitespace-nowrap shrink-0 capitalize"
                >
                  {st} ({count})
                </Button>
              );
            })}
          </div>

          {/* Search, Payment, Date & Sort Controls */}
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-2.5">
            <div className="relative flex-1 xl:max-w-xs">
              <Search
                className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                aria-label="Search orders by order number, customer, product, or invoice"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Search order #, customer, SKU, invoice..."
                className="nx-input min-h-[44px] sm:min-h-[38px] w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:border-violet-500"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Select
                aria-label="Filter by payment status"
                value={paymentFilter}
                onChange={(e) => {
                  setPaymentFilter(e.target.value as OrderPaymentFilter);
                  setCurrentPage(1);
                }}
                containerClassName="!w-auto"
                className="!min-h-[44px] sm:!min-h-[38px] !py-1.5 !text-xs !w-auto"
              >
                <option value="all">All Payments</option>
                <option value="outstanding">Outstanding Balance</option>
                <option value="paid">Paid</option>
                <option value="partially_paid">Partially Paid</option>
                <option value="unpaid">Unpaid Invoice</option>
                <option value="overdue">Overdue Invoice</option>
                <option value="unbilled">Unbilled</option>
              </Select>

              <Select
                aria-label="Filter by order date range"
                value={dateRangeFilter}
                onChange={(e) => {
                  setDateRangeFilter(e.target.value as OrderDateRangeFilter);
                  setCurrentPage(1);
                }}
                containerClassName="!w-auto"
                className="!min-h-[44px] sm:!min-h-[38px] !py-1.5 !text-xs !w-auto"
              >
                <option value="all">All Dates</option>
                <option value="today">Today</option>
                <option value="7d">Last 7 Days</option>
                <option value="30d">Last 30 Days</option>
                <option value="90d">Last 90 Days</option>
              </Select>

              <Select
                aria-label="Sort orders"
                value={sortBy}
                onChange={(e) => {
                  setSortBy(e.target.value as OrderSortKey);
                  setCurrentPage(1);
                }}
                containerClassName="!w-auto"
                className="!min-h-[44px] sm:!min-h-[38px] !py-1.5 !text-xs !w-auto"
              >
                <option value="newest">Sort: Newest First</option>
                <option value="oldest">Sort: Oldest First</option>
                <option value="total_desc">Sort: Highest Total</option>
                <option value="total_asc">Sort: Lowest Total</option>
                <option value="customer">Sort: Customer (A–Z)</option>
                <option value="status">Sort: Order Status</option>
              </Select>

              {hasActiveFilters && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={resetFilters}
                  leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
                  className="whitespace-nowrap shrink-0"
                >
                  Reset
                </Button>
              )}
            </div>
          </div>
        </div>

        {/* Empty State or Records */}
        {filteredOrders.length === 0 ? (
          <EmptyState
            className="border-0 rounded-none"
            icon={<ShoppingCart className="w-5 h-5" />}
            title={
              hasActiveFilters
                ? 'No sales orders match your current filters'
                : 'No sales orders recorded yet'
            }
            description={
              hasActiveFilters
                ? 'Clear or adjust your status, payment, date range, or search filters to view matching orders.'
                : 'Create a multi-line sales order linked to your CRM customers and warehouse inventory.'
            }
            action={
              hasActiveFilters ? (
                <Button variant="secondary" size="sm" onClick={resetFilters}>
                  Reset Filters
                </Button>
              ) : canCreate ? (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={openOrderBuilder}
                  leftIcon={<Plus className="w-3.5 h-3.5" />}
                >
                  New Sales Order
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            {/* Desktop Orders Table */}
            <div className="hidden md:block overflow-x-auto w-full">
              <table className="w-full text-left border-collapse">
                <caption className="sr-only">Sales orders table</caption>
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    <th scope="col" className="py-3 px-4">
                      Order # &amp; Date
                    </th>
                    <th scope="col" className="py-3 px-4">
                      Customer
                    </th>
                    <th scope="col" className="py-3 px-4">
                      Items &amp; Stock Ledger
                    </th>
                    <th scope="col" className="py-3 px-4">
                      Payment
                    </th>
                    <th scope="col" className="py-3 px-4">
                      Order Status
                    </th>
                    <th scope="col" className="py-3 px-4 text-right">
                      Order Total
                    </th>
                    <th scope="col" className="py-3 px-4 text-right">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                  {paginatedOrders.map((ord: any) => {
                    const items = getOrderLines(ord.id);
                    const pay = computeOrderPaymentSummary(ord, invoices, orgTodayIso);
                    const firstItemName = items[0]?.productName || 'Standard Item';
                    const extraItemCount = Math.max(0, items.length - 1);
                    const totalQty = items.reduce(
                      (sum: number, it: any) => sum + Number(it?.quantity || 0),
                      0
                    );
                    const createdIso = ord.createdAt
                      ? getTodayIsoDate(Date.parse(String(ord.createdAt)) || Date.now(), orgTimezone)
                      : '—';

                    return (
                      <tr
                        key={ord.id}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-3.5 px-4">
                          <button
                            type="button"
                            onClick={() => openOrderDetail(ord)}
                            className="font-mono font-semibold text-violet-600 dark:text-violet-400 hover:underline text-left cursor-pointer"
                          >
                            {ord.orderNumber}
                          </button>
                          <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 flex items-center gap-1 mt-0.5">
                            <Calendar className="w-3 h-3 shrink-0" aria-hidden="true" />
                            <span>{createdIso}</span>
                          </div>
                        </td>

                        <td className="py-3.5 px-4">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {ord.customerName}
                          </div>
                          {ord.customerId && canViewCrm ? (
                            <button
                              type="button"
                              onClick={() => {
                                requestCrmCustomerFocus(Number(ord.customerId));
                                setActiveModule('crm');
                              }}
                              className="text-[11px] text-slate-500 hover:text-violet-600 dark:text-slate-400 dark:hover:text-violet-400 cursor-pointer"
                            >
                              Customer #{ord.customerId}
                            </button>
                          ) : (
                            <div className="text-[11px] text-slate-400">
                              {ord.customerId ? `Customer #${ord.customerId}` : 'Direct Buyer'}
                            </div>
                          )}
                        </td>

                        <td className="py-3.5 px-4">
                          <div className="text-slate-800 dark:text-slate-200 font-medium truncate max-w-[220px]">
                            {firstItemName}
                            {extraItemCount > 0 ? ` +${extraItemCount} more` : ''}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                            {items.length || 1} line{items.length === 1 ? '' : 's'} ·{' '}
                            {totalQty || 1} unit{totalQty === 1 ? '' : 's'} ·{' '}
                            {ord.stockDeducted ? (
                              <span className="text-emerald-600 dark:text-emerald-400">
                                Stock deducted
                              </span>
                            ) : (
                              <span>Unallocated</span>
                            )}
                          </div>
                        </td>

                        <td className="py-3.5 px-4">
                          <StatusBadge tone={getPaymentStatusTone(pay.paymentStatus)}>
                            {formatPaymentStatusLabel(pay.paymentStatus)}
                          </StatusBadge>
                          {pay.linkedInvoices.length > 0 && (
                            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-1">
                              {pay.linkedInvoices[0].invoiceNumber}
                              {pay.linkedInvoices.length > 1
                                ? ` +${pay.linkedInvoices.length - 1}`
                                : ''}
                            </div>
                          )}
                        </td>

                        <td className="py-3.5 px-4">
                          <StatusBadge tone={getOrderStatusTone(ord.status)}>
                            {ord.status}
                          </StatusBadge>
                        </td>

                        <td className="py-3.5 px-4 text-right">
                          <div className="font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                            {formatCurrency(ord.totalAmount)}
                          </div>
                          <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            Sub {formatCurrency(ord.subtotalAmount || ord.totalAmount)} · Tax{' '}
                            {formatCurrency(ord.taxAmount || 0)}
                          </div>
                        </td>

                        <td className="py-3.5 px-4 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => openOrderDetail(ord)}
                              leftIcon={<Eye className="w-3.5 h-3.5" />}
                              aria-label={`View details for ${ord.orderNumber}`}
                            >
                              Details
                            </Button>

                            {canCreateInvoice &&
                              ord.status !== 'cancelled' &&
                              pay.linkedInvoices.length === 0 && (
                                <Button
                                  variant="primary"
                                  size="sm"
                                  loading={invoicingOrderId === ord.id}
                                  onClick={() => handleGenerateInvoiceFromOrder(ord)}
                                  leftIcon={<FileText className="w-3.5 h-3.5" />}
                                  title="Generate Invoice from Order"
                                >
                                  Invoice
                                </Button>
                              )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Order Cards */}
            <div className="md:hidden divide-y divide-slate-200 dark:divide-slate-800">
              {paginatedOrders.map((ord: any) => {
                const items = getOrderLines(ord.id);
                const pay = computeOrderPaymentSummary(ord, invoices, orgTodayIso);
                const createdIso = ord.createdAt
                  ? getTodayIsoDate(Date.parse(String(ord.createdAt)) || Date.now(), orgTimezone)
                  : '—';

                return (
                  <div key={ord.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => openOrderDetail(ord)}
                          className="font-mono text-sm font-semibold text-violet-600 dark:text-violet-400 hover:underline text-left cursor-pointer"
                        >
                          {ord.orderNumber}
                        </button>
                        <div className="text-xs font-medium text-slate-900 dark:text-white truncate mt-0.5">
                          {ord.customerName}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <StatusBadge tone={getOrderStatusTone(ord.status)}>
                          {ord.status}
                        </StatusBadge>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div>
                        <div className="text-[11px] text-slate-400">Order Total</div>
                        <div className="font-mono tabular-nums font-bold text-slate-900 dark:text-white mt-0.5">
                          {formatCurrency(ord.totalAmount)}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          {items.length || 1} line item(s) ·{' '}
                          {ord.stockDeducted ? 'Stock deducted' : 'Unallocated'}
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-400">Date &amp; Payment</div>
                        <div className="font-mono tabular-nums text-slate-700 dark:text-slate-300 mt-0.5">
                          {createdIso}
                        </div>
                        <div className="mt-1">
                          <StatusBadge tone={getPaymentStatusTone(pay.paymentStatus)}>
                            {formatPaymentStatusLabel(pay.paymentStatus)}
                          </StatusBadge>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => openOrderDetail(ord)}
                        leftIcon={<Eye className="w-3.5 h-3.5" />}
                        className="flex-1"
                      >
                        Details
                      </Button>

                      {canCreateInvoice &&
                        ord.status !== 'cancelled' &&
                        pay.linkedInvoices.length === 0 && (
                          <Button
                            variant="primary"
                            size="sm"
                            loading={invoicingOrderId === ord.id}
                            onClick={() => handleGenerateInvoiceFromOrder(ord)}
                            leftIcon={<FileText className="w-3.5 h-3.5" />}
                            className="flex-1"
                          >
                            Invoice
                          </Button>
                        )}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}

        <TablePagination
          totalItems={filteredOrders.length}
          currentPage={pagination.currentPage}
          pageSize={PAGE_SIZE}
          onPageChange={setCurrentPage}
        />
      </Card>

      {/* Multi-Line Sales Order Builder Modal */}
      <Modal
        isOpen={builderOpen}
        onClose={() => !submitting && setBuilderOpen(false)}
        title="Create Multi-Item Sales Order"
        subtitle="Subtotals, discounts, taxes, and atomic warehouse stock deductions are verified on the server."
        icon={<ShoppingCart className="w-4 h-4" />}
        size="xl"
        className="!max-w-4xl"
      >
        <form onSubmit={handleCreateOrder} className="space-y-5" noValidate>
          {builderError && (
            <AlertBanner tone="error" onDismiss={() => setBuilderError(null)}>
              {builderError}
            </AlertBanner>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <Select
              label="Select CRM Customer"
              value={selectedCustomerId}
              onChange={(e) => handleSelectCustomer(e.target.value)}
            >
              <option value="">-- Custom / Walk-in Client --</option>
              {customers.map((c: any) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.company || c.email})
                </option>
              ))}
            </Select>

            <Input
              label="Customer Name on Order"
              required
              autoFocus
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder="Customer or Company Name"
            />

            <Select
              label="Initial Order State"
              value={initialStatus}
              onChange={(e) => {
                const next = e.target.value as 'draft' | 'confirmed';
                setInitialStatus(next);
                if (next === 'draft') {
                  setSelectedWarehouseId('');
                }
              }}
            >
              <option value="confirmed">Confirmed (Deduct Stock Immediately)</option>
              <option value="draft">Draft (Allocate Warehouse Later)</option>
            </Select>
          </div>

          {selectedBuilderCustomer && (
            <div className="px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 text-xs text-slate-600 dark:text-slate-300 flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="font-medium text-slate-900 dark:text-white inline-flex items-center gap-1.5">
                <Building2 className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
                {selectedBuilderCustomer.company || selectedBuilderCustomer.name}
              </span>
              <span className="font-mono text-[11px]">{selectedBuilderCustomer.email}</span>
              {selectedBuilderCustomer.taxId && (
                <span className="font-mono text-[11px]">
                  Tax ID: {selectedBuilderCustomer.taxId}
                </span>
              )}
            </div>
          )}

          {/* Fulfillment Warehouse Selector / Notice */}
          {builderFulfillmentCheck.hasCatalogProducts && initialStatus === 'draft' && (
            <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 text-xs text-slate-600 dark:text-slate-300 flex items-start gap-2">
              <Warehouse className="w-4 h-4 text-violet-500 mt-0.5 shrink-0" aria-hidden="true" />
              <span>
                Draft orders remain unallocated and do not deduct warehouse stock. You will select an active fulfillment warehouse when confirming this draft.
              </span>
            </div>
          )}

          {builderFulfillmentCheck.hasCatalogProducts &&
            initialStatus === 'confirmed' &&
            builderFulfillmentCheck.requiresWarehouseSelection && (
              <div className="p-3.5 rounded-xl border border-violet-500/30 bg-violet-500/5 space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <label className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                    <Warehouse className="w-3.5 h-3.5 text-violet-500" aria-hidden="true" />
                    Fulfillment Warehouse *
                  </label>
                  <span className="text-[11px] font-mono text-slate-500">
                    Single active warehouse per order (split allocation not supported)
                  </span>
                </div>

                <Select
                  aria-label="Fulfillment warehouse"
                  value={selectedWarehouseId}
                  onChange={(e) => setSelectedWarehouseId(e.target.value)}
                >
                  <option value="">-- Select Active Fulfillment Warehouse --</option>
                  {activeWarehouses.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name} ({w.code}){w.location ? ` · ${w.location}` : ''}
                    </option>
                  ))}
                </Select>

                {builderFulfillmentCheck.lines.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] font-mono">
                    {builderFulfillmentCheck.lines.map((ln) => (
                      <div
                        key={ln.productId}
                        className={`px-2.5 py-1.5 rounded border flex items-center justify-between ${
                          ln.sufficient
                            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                            : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                        }`}
                      >
                        <span className="truncate mr-2">{ln.productName}</span>
                        <span>
                          Avail: {ln.warehouseAvailable} / Req: {ln.requestedQuantity}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {!builderFulfillmentCheck.eligible && builderFulfillmentCheck.error && (
                  <p className="text-[11px] text-rose-600 dark:text-rose-300 flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{builderFulfillmentCheck.error}</span>
                  </p>
                )}
              </div>
            )}

          {/* Line Items Table */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Order Line Items ({lines.length})
              </label>
              <Button
                variant="secondary"
                size="sm"
                onClick={addLineRow}
                leftIcon={<Plus className="w-3.5 h-3.5" />}
              >
                Add Line Item
              </Button>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs min-w-[700px]">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    <th className="p-2.5">Catalog Product</th>
                    <th className="p-2.5">Product / Service Description *</th>
                    <th className="p-2.5 w-20">Qty *</th>
                    <th className="p-2.5 w-28">Unit Price *</th>
                    <th className="p-2.5 w-24">Discount</th>
                    <th className="p-2.5 w-20">Tax %</th>
                    <th className="p-2.5 w-28 text-right">Line Total</th>
                    <th className="p-2.5 w-10"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {lines.map((line, index) => (
                    <tr key={index}>
                      <td className="p-2">
                        <select
                          aria-label={`Line ${index + 1} catalog product`}
                          value={line.productId}
                          onChange={(e) => handleProductPick(index, e.target.value)}
                          className="nx-select w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                        >
                          <option value="">Custom Item</option>
                          {activeProducts.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} (Avail: {(Number(p.stockQuantity) || 0) - (Number(p.reservedQuantity) || 0)})
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="p-2">
                        <input
                          type="text"
                          required
                          aria-label={`Line ${index + 1} description`}
                          value={line.productName}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((r, i) =>
                                i === index ? { ...r, productName: e.target.value } : r
                              )
                            )
                          }
                          placeholder="Product or service name"
                          className="nx-input w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="number"
                          min="1"
                          step="1"
                          required
                          aria-label={`Line ${index + 1} quantity`}
                          value={line.quantity}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((r, i) =>
                                i === index ? { ...r, quantity: Number(e.target.value) } : r
                              )
                            )
                          }
                          className="nx-input w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums text-xs text-slate-900 dark:text-white"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          required
                          aria-label={`Line ${index + 1} unit price`}
                          value={line.unitPrice}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((r, i) =>
                                i === index ? { ...r, unitPrice: e.target.value } : r
                              )
                            )
                          }
                          className="nx-input w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums text-xs text-slate-900 dark:text-white"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          aria-label={`Line ${index + 1} discount`}
                          value={line.discountAmount}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((r, i) =>
                                i === index ? { ...r, discountAmount: e.target.value } : r
                              )
                            )
                          }
                          className="nx-input w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums text-xs text-slate-900 dark:text-white"
                        />
                      </td>
                      <td className="p-2">
                        <input
                          type="number"
                          min="0"
                          max="100"
                          step="0.01"
                          aria-label={`Line ${index + 1} tax rate`}
                          value={line.taxRate}
                          onChange={(e) =>
                            setLines((prev) =>
                              prev.map((r, i) =>
                                i === index ? { ...r, taxRate: e.target.value } : r
                              )
                            )
                          }
                          className="nx-input w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono tabular-nums text-xs text-slate-900 dark:text-white"
                        />
                      </td>
                      <td className="p-2 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                        {formatCurrency(liveDraftTotals.lineTotals[index] || 0)}
                      </td>
                      <td className="p-2 text-center">
                        <button
                          type="button"
                          disabled={lines.length <= 1}
                          onClick={() => removeLineRow(index)}
                          aria-label={`Remove line ${index + 1}`}
                          className="text-slate-400 hover:text-rose-500 disabled:opacity-30 cursor-pointer"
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

          {/* Notes & Summary */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
            <Textarea
              label="Fulfillment & Delivery Notes"
              rows={3}
              value={orderNotes}
              onChange={(e) => setOrderNotes(e.target.value)}
              placeholder="Warehouse dispatch instructions, shipping address, or PO reference..."
            />

            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-1.5 text-xs">
              <div className="flex justify-between text-slate-500 dark:text-slate-400">
                <span>Subtotal:</span>
                <span className="font-mono tabular-nums">
                  {formatCurrency(liveDraftTotals.subtotal)}
                </span>
              </div>
              <div className="flex justify-between text-slate-500 dark:text-slate-400">
                <span>Total Discount:</span>
                <span className="font-mono tabular-nums">
                  -{formatCurrency(liveDraftTotals.discount)}
                </span>
              </div>
              <div className="flex justify-between text-slate-500 dark:text-slate-400">
                <span>Estimated Tax:</span>
                <span className="font-mono tabular-nums">
                  {formatCurrency(liveDraftTotals.tax)}
                </span>
              </div>
              <div className="flex justify-between pt-2 border-t border-slate-200 dark:border-slate-800 text-sm font-bold text-slate-900 dark:text-white">
                <span>Grand Total:</span>
                <span className="font-mono tabular-nums">
                  {formatCurrency(liveDraftTotals.total)}
                </span>
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setBuilderOpen(false)}
              disabled={submitting}
            >
              Cancel
            </Button>
            <button
              type="submit"
              disabled={
                submitting ||
                (initialStatus === 'confirmed' &&
                  builderFulfillmentCheck.hasCatalogProducts &&
                  !builderFulfillmentCheck.eligible)
              }
              className="nx-touch-target inline-flex items-center justify-center rounded-lg px-4 py-2 text-xs font-medium bg-violet-600 hover:bg-violet-500 disabled:opacity-50 disabled:cursor-not-allowed text-white transition-colors cursor-pointer"
            >
              {submitting ? 'Creating Order...' : 'Create Sales Order'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Order Detail & Workflow Drawer */}
      <Drawer
        isOpen={Boolean(detailOrder)}
        onClose={closeOrderDetail}
        ariaLabel="Sales Order Details"
        closeLabel="Close order details"
        eyebrow="Sales Order Record & Fulfillment"
        title={
          detailOrder ? `${detailOrder.orderNumber} — ${detailOrder.customerName}` : ''
        }
        size="xl"
        badge={
          detailOrder ? (
            <StatusBadge tone={getOrderStatusTone(detailOrder.status)}>
              {detailOrder.status}
            </StatusBadge>
          ) : undefined
        }
        headerActions={
          detailOrder &&
          canCreateInvoice &&
          detailOrder.status !== 'cancelled' &&
          (detailPaymentSummary?.linkedInvoices.length || 0) === 0 ? (
            <Button
              variant="primary"
              size="sm"
              loading={invoicingOrderId === detailOrder.id}
              onClick={() => handleGenerateInvoiceFromOrder(detailOrder)}
              leftIcon={<FileText className="w-3.5 h-3.5" />}
            >
              Generate Invoice
            </Button>
          ) : undefined
        }
      >
        {detailOrder && (
          <>
            {detailError && (
              <AlertBanner tone="error" onDismiss={() => setDetailError(null)}>
                {detailError}
              </AlertBanner>
            )}

            {/* Order Summary & Cross-Module Links */}
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Customer Account
                  </div>
                  <div className="font-semibold text-slate-900 dark:text-white text-sm">
                    {detailOrder.customerName}
                  </div>
                  {detailCustomer && (
                    <div className="text-[11px] text-slate-600 dark:text-slate-400 space-y-0.5">
                      {detailCustomer.company && <div>{detailCustomer.company}</div>}
                      <div className="font-mono break-all">{detailCustomer.email}</div>
                      {detailCustomer.phone && (
                        <div className="font-mono">{detailCustomer.phone}</div>
                      )}
                      {detailCustomer.taxId && (
                        <div className="font-mono">Tax ID: {detailCustomer.taxId}</div>
                      )}
                    </div>
                  )}
                  {detailOrder.customerId && canViewCrm && (
                    <div className="pt-1">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          requestCrmCustomerFocus(Number(detailOrder.customerId));
                          closeOrderDetail();
                          setActiveModule('crm');
                        }}
                        leftIcon={<UserCheck className="w-3.5 h-3.5" />}
                        rightIcon={<ArrowRight className="w-3.5 h-3.5" />}
                      >
                        Open Customer #{detailOrder.customerId} in CRM
                      </Button>
                    </div>
                  )}
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">Order Date</span>
                    <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                      {formatOrderTimestamp(detailOrder.createdAt)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">Last Updated</span>
                    <span className="font-mono tabular-nums text-slate-800 dark:text-slate-200">
                      {formatOrderTimestamp(detailOrder.updatedAt)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 dark:text-slate-400">Inventory Ledger</span>
                    <span className="font-mono text-slate-800 dark:text-slate-200">
                      {detailOrder.stockDeducted ? 'Stock Deducted' : 'Not Deducted'}
                    </span>
                  </div>
                  {recordedDetailWarehouse && (
                    <div className="inline-flex items-center gap-1.5 text-[11px] font-mono text-emerald-600 dark:text-emerald-400 pt-1">
                      <Warehouse className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>
                        Fulfilled from: {recordedDetailWarehouse.name} (
                        {recordedDetailWarehouse.code})
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Payment, Invoice, Quotation & Inventory Cross-Links */}
              <div className="pt-3 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Billing &amp; Payment Status
                  </div>
                  {detailPaymentSummary && (
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <StatusBadge
                          tone={getPaymentStatusTone(detailPaymentSummary.paymentStatus)}
                        >
                          {formatPaymentStatusLabel(detailPaymentSummary.paymentStatus)}
                        </StatusBadge>
                        {detailPaymentSummary.linkedInvoices.length > 0 && (
                          <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
                            Paid {formatCurrency(detailPaymentSummary.paidAmount)} /{' '}
                            {formatCurrency(detailPaymentSummary.invoicedAmount)}
                          </span>
                        )}
                      </div>
                      {detailPaymentSummary.linkedInvoices.length > 0 && (
                        <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          Invoices:{' '}
                          {detailPaymentSummary.linkedInvoices
                            .map((inv: any) => inv.invoiceNumber)
                            .join(', ')}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-end justify-start sm:justify-end gap-2">
                  {detailLinkedQuotation && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-600 dark:text-slate-300">
                      <FileCheck2 className="w-3.5 h-3.5 text-violet-500" aria-hidden="true" />
                      From {detailLinkedQuotation.quotationNumber}
                    </span>
                  )}
                  {canViewBilling && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        closeOrderDetail();
                        setActiveModule('quotations-invoices');
                      }}
                      rightIcon={<ArrowUpRight className="w-3.5 h-3.5" />}
                    >
                      Quotations &amp; Invoices
                    </Button>
                  )}
                  {canViewInventory && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        closeOrderDetail();
                        setActiveModule('products-inventory');
                      }}
                      rightIcon={<ArrowUpRight className="w-3.5 h-3.5" />}
                    >
                      Inventory
                    </Button>
                  )}
                </div>
              </div>

              {detailOrder.notes && (
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                    Order &amp; Delivery Notes
                  </div>
                  <p className="text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-wrap">
                    {detailOrder.notes}
                  </p>
                </div>
              )}
            </div>

            {/* Warehouse Selection for Unfulfilled Draft Confirmation */}
            {canEdit &&
              !detailOrder.stockDeducted &&
              detailOrder.status !== 'cancelled' &&
              detailFulfillmentCheck?.hasCatalogProducts &&
              detailFulfillmentCheck.requiresWarehouseSelection && (
                <div className="p-3.5 rounded-xl border border-violet-500/30 bg-violet-500/5 space-y-2.5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                      <Warehouse className="w-3.5 h-3.5 text-violet-500" aria-hidden="true" />
                      Fulfillment Warehouse Required to Confirm *
                    </label>
                    <span className="text-[11px] font-mono text-slate-500">
                      Single active warehouse per order (split allocation not supported)
                    </span>
                  </div>

                  <Select
                    aria-label="Detail fulfillment warehouse"
                    value={detailWarehouseId}
                    onChange={(e) => setDetailWarehouseId(e.target.value)}
                  >
                    <option value="">-- Select Active Fulfillment Warehouse --</option>
                    {activeWarehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} ({w.code}){w.location ? ` · ${w.location}` : ''}
                      </option>
                    ))}
                  </Select>

                  {detailFulfillmentCheck.lines.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] font-mono">
                      {detailFulfillmentCheck.lines.map((ln) => (
                        <div
                          key={ln.productId}
                          className={`px-2.5 py-1.5 rounded border flex items-center justify-between ${
                            ln.sufficient
                              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                              : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                          }`}
                        >
                          <span className="truncate mr-2">{ln.productName}</span>
                          <span>
                            Avail: {ln.warehouseAvailable} / Req: {ln.requestedQuantity}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {!detailFulfillmentCheck.eligible && detailFulfillmentCheck.error && (
                    <p className="text-[11px] text-rose-600 dark:text-rose-300 flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>{detailFulfillmentCheck.error}</span>
                    </p>
                  )}
                </div>
              )}

            {/* State Transition Controls */}
            {canEdit && (
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs">
                    <span className="text-slate-500 dark:text-slate-400 mr-2">
                      Workflow State:
                    </span>
                    <StatusBadge tone={getOrderStatusTone(detailOrder.status)}>
                      {detailOrder.status}
                    </StatusBadge>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {(['draft', 'confirmed', 'processing', 'completed'] as const).map((st) => {
                      const validTransition = canTransitionOrderStatus(detailOrder.status, st);
                      const needsWhConfirmation =
                        !detailOrder.stockDeducted &&
                        ['confirmed', 'processing', 'completed'].includes(st) &&
                        Boolean(detailFulfillmentCheck?.hasCatalogProducts) &&
                        !Boolean(detailFulfillmentCheck?.eligible);
                      const isDisabled =
                        !validTransition ||
                        detailOrder.status === st ||
                        detailOrder.status === 'cancelled' ||
                        needsWhConfirmation ||
                        transitioningStatus !== null;
                      return (
                        <button
                          key={st}
                          type="button"
                          disabled={isDisabled}
                          onClick={() => handleOrderStatusTransition(detailOrder.id, st)}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-[11px] font-mono uppercase hover:bg-violet-600 hover:text-white hover:border-violet-600 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
                        >
                          {`Mark ${st}`}
                        </button>
                      );
                    })}

                    {canTransitionOrderStatus(detailOrder.status, 'cancelled') && (
                      <>
                        {confirmCancelOrderId === detailOrder.id ? (
                          <button
                            type="button"
                            disabled={transitioningStatus !== null}
                            onClick={() =>
                              handleOrderStatusTransition(detailOrder.id, 'cancelled')
                            }
                            className="px-2.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-mono uppercase cursor-pointer"
                          >
                            Confirm Cancel &amp; Restore Stock
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmCancelOrderId(detailOrder.id)}
                            className="px-2.5 py-1.5 rounded-lg border border-rose-500/40 text-rose-600 dark:text-rose-400 text-[11px] font-mono uppercase hover:bg-rose-500/10 cursor-pointer"
                          >
                            Cancel Order
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>

                {detailOrder.status !== 'completed' && detailOrder.status !== 'cancelled' && (
                  <Input
                    aria-label="Optional workflow transition note"
                    value={transitionNote}
                    onChange={(e) => setTransitionNote(e.target.value)}
                    placeholder="Optional fulfillment or tracking note for this status update..."
                  />
                )}
              </div>
            )}

            {/* Line Items & Financial Breakdown */}
            <div className="space-y-3">
              <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Order Line Items ({getOrderLines(detailOrder.id).length})
              </h4>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs min-w-[560px]">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      <th className="p-2.5">Product</th>
                      <th className="p-2.5 text-right">Qty</th>
                      <th className="p-2.5 text-right">Unit Price</th>
                      <th className="p-2.5 text-right">Discount</th>
                      <th className="p-2.5 text-right">Tax</th>
                      <th className="p-2.5 text-right">Line Total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {getOrderLines(detailOrder.id).map((item: any) => (
                      <tr key={item.id}>
                        <td className="p-2.5">
                          <div className="font-medium text-slate-900 dark:text-white">
                            {item.productName}
                          </div>
                          <div className="font-mono text-[10px] text-slate-400">
                            SKU: {item.sku || '—'}
                          </div>
                        </td>
                        <td className="p-2.5 text-right font-mono tabular-nums">
                          {item.quantity}
                        </td>
                        <td className="p-2.5 text-right font-mono tabular-nums">
                          {formatCurrency(item.unitPrice)}
                        </td>
                        <td className="p-2.5 text-right font-mono tabular-nums">
                          {formatCurrency(item.discountAmount)}
                        </td>
                        <td className="p-2.5 text-right font-mono tabular-nums">
                          {formatCurrency(item.taxAmount)} ({item.taxRate}%)
                        </td>
                        <td className="p-2.5 text-right font-mono tabular-nums font-semibold">
                          {formatCurrency(item.lineTotal)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Financial Totals Breakdown */}
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 space-y-1.5 text-xs">
                <div className="flex justify-between text-slate-500 dark:text-slate-400">
                  <span>Subtotal</span>
                  <span className="font-mono tabular-nums">
                    {formatCurrency(detailOrder.subtotalAmount || detailOrder.totalAmount)}
                  </span>
                </div>
                <div className="flex justify-between text-slate-500 dark:text-slate-400">
                  <span>Discount</span>
                  <span className="font-mono tabular-nums">
                    -{formatCurrency(detailOrder.discountAmount || 0)}
                  </span>
                </div>
                <div className="flex justify-between text-slate-500 dark:text-slate-400">
                  <span>Tax</span>
                  <span className="font-mono tabular-nums">
                    {formatCurrency(detailOrder.taxAmount || 0)}
                  </span>
                </div>
                <div className="flex justify-between pt-2 border-t border-slate-200 dark:border-slate-800 text-sm font-bold text-slate-900 dark:text-white">
                  <span>Grand Total</span>
                  <span className="font-mono tabular-nums">
                    {formatCurrency(detailOrder.totalAmount)}
                  </span>
                </div>
              </div>
            </div>

            {/* Order Status History */}
            <div className="space-y-3">
              <h4 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                Order Status History
              </h4>
              {parseOrderStatusHistory(detailOrder).length === 0 ? (
                <div className="text-xs text-slate-500 dark:text-slate-400 p-4 rounded-lg border border-slate-200 dark:border-slate-800">
                  No status transitions logged yet.
                </div>
              ) : (
                <div className="space-y-2">
                  {parseOrderStatusHistory(detailOrder).map((h, idx) => (
                    <div
                      key={idx}
                      className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/40 text-xs space-y-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <StatusBadge tone={getOrderStatusTone(h.status)}>
                          {h.status}
                        </StatusBadge>
                        <span className="font-mono tabular-nums text-[11px] text-slate-400">
                          {h.timestamp ? formatOrderTimestamp(h.timestamp) : 'Recorded'}
                        </span>
                      </div>
                      {h.note && (
                        <p className="text-slate-700 dark:text-slate-300">{h.note}</p>
                      )}
                      <div className="text-[11px] font-mono text-slate-400 break-all">
                        Actor: {h.actorEmail}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </Drawer>
    </div>
  );
};
