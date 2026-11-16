import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  Eye,
  FileText,
  PackageCheck,
  Plus,
  Search,
  ShoppingCart,
  Trash2,
  Warehouse,
  X,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';
import {
  evaluateWarehouseOrderFulfillment,
  InventoryTransactionRecord,
  ProductRecord,
  WarehouseRecord,
  WarehouseStockRecord,
} from '../../lib/inventoryModule.ts';

interface OrderDraftLine {
  productId: string;
  sku: string;
  productName: string;
  quantity: number;
  unitPrice: string;
  discountAmount: string;
  taxRate: string;
}

export interface SalesOrdersModuleViewProps {
  initialBuilderOpen?: boolean;
  initialOrderStatus?: 'draft' | 'confirmed';
  initialLines?: OrderDraftLine[];
  initialSelectedWarehouseId?: string;
  initialDetailOrderId?: number | null;
  initialDetailWarehouseId?: string;
}

export const SalesOrdersModuleView: React.FC<SalesOrdersModuleViewProps> = ({
  initialBuilderOpen = false,
  initialOrderStatus = 'confirmed',
  initialLines,
  initialSelectedWarehouseId = '',
  initialDetailOrderId = null,
  initialDetailWarehouseId = '',
}) => {
  const { bundle, activeOrg, effectiveRole, apiRequest, formatCurrency, setActiveModule } =
    useWorkspace();

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  const [builderOpen, setBuilderOpen] = useState(initialBuilderOpen);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [customerName, setCustomerName] = useState('');
  const [initialStatus, setInitialStatus] = useState<'draft' | 'confirmed'>(initialOrderStatus);
  const [selectedWarehouseId, setSelectedWarehouseId] = useState<string>(initialSelectedWarehouseId);
  const [orderNotes, setOrderNotes] = useState('');
  const [lines, setLines] = useState<OrderDraftLine[]>(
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
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [feedbackSuccess, setFeedbackSuccess] = useState<string | null>(null);

  const initialFoundDetailOrder =
    initialDetailOrderId !== null && initialDetailOrderId !== undefined
      ? (bundle?.orders || []).find((o: any) => o.id === initialDetailOrderId) || null
      : null;

  // Order Details Modal
  const [detailOrder, setDetailOrder] = useState<any | null>(initialFoundDetailOrder);
  const [detailWarehouseId, setDetailWarehouseId] = useState<string>(initialDetailWarehouseId);
  const [confirmCancelOrderId, setConfirmCancelOrderId] = useState<number | null>(null);

  const canCreate = ['owner', 'admin', 'manager'].includes(effectiveRole);
  const canEdit = ['owner', 'admin', 'manager'].includes(effectiveRole);

  const orders = bundle?.orders || [];
  const orderItems = bundle?.orderItems || [];
  const customers = (bundle?.customers || []).filter((c: any) => !c.isArchived);
  const products = (bundle?.products || []) as ProductRecord[];
  const activeProducts = products.filter((p) => !p.isArchived);
  const warehouses = (bundle?.warehouses || []) as WarehouseRecord[];
  const activeWarehouses = warehouses.filter((w) => w.status === 'active');
  const warehouseStock = (bundle?.warehouseStock || []) as WarehouseStockRecord[];
  const inventoryTransactions = (bundle?.inventoryTransactions || []) as InventoryTransactionRecord[];
  const allowNegativeStock = Boolean(activeOrg?.allowNegativeStock);

  const filteredOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return orders.filter((o: any) => {
      if (statusFilter !== 'all' && o.status !== statusFilter) return false;
      if (!q) return true;
      return (
        (o.orderNumber || '').toLowerCase().includes(q) ||
        (o.customerName || '').toLowerCase().includes(q) ||
        (o.status || '').toLowerCase().includes(q)
      );
    });
  }, [orders, searchQuery, statusFilter]);

  const liveDraftTotals = useMemo(() => {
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
      const lineTax = (net * rate) / 100;
      subtotal += gross;
      discount += Math.min(gross, disc);
      tax += lineTax;
    });
    return {
      subtotal,
      discount,
      tax,
      total: subtotal - discount + tax,
    };
  }, [lines]);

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
    setFeedbackError(null);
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
    setFeedbackError(null);
    setFeedbackSuccess(null);

    if (
      initialStatus === 'confirmed' &&
      builderFulfillmentCheck.hasCatalogProducts &&
      !builderFulfillmentCheck.eligible
    ) {
      setFeedbackError(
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
        notes: orderNotes,
        taxRate: Number(activeOrg?.defaultTaxRate || 18),
        items: lines.map((l) => ({
          productId: l.productId ? Number(l.productId) : null,
          sku: l.sku,
          productName: l.productName,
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
      setFeedbackSuccess(
        `Created Sales Order ${res.order?.orderNumber} (${formatCurrency(res.order?.totalAmount)}).`
      );
      setBuilderOpen(false);
    } catch (err: any) {
      setFeedbackError(err.message || 'Failed to create sales order.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleOrderStatusTransition = async (orderId: number, nextStatus: string) => {
    setFeedbackError(null);
    setFeedbackSuccess(null);
    const targetOrder = detailOrder?.id === orderId ? detailOrder : orders.find((o: any) => o.id === orderId);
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
        setFeedbackError(
          check.error || 'Select an active fulfillment warehouse with sufficient stock.'
        );
        return;
      }
    }

    try {
      const body: Record<string, any> = {
        status: nextStatus,
        note: `Status transitioned to ${nextStatus.toUpperCase()}`,
      };
      if (transitioningToDeducted && detailWarehouseId) {
        body.warehouseId = Number(detailWarehouseId);
      }
      const res = await apiRequest(`/orders/${orderId}/status`, {
        method: 'PATCH',
        body,
      });
      setFeedbackSuccess(
        `Order ${res.order?.orderNumber} transitioned to ${nextStatus.toUpperCase()}.`
      );
      setConfirmCancelOrderId(null);
      if (detailOrder?.id === orderId) {
        setDetailOrder(res.order);
        setDetailWarehouseId('');
      }
    } catch (err: any) {
      setFeedbackError(err.message || 'Failed to update order status.');
    }
  };

  const handleGenerateInvoiceFromOrder = async (order: any) => {
    setFeedbackError(null);
    setFeedbackSuccess(null);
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
      setFeedbackSuccess(
        `Generated Invoice ${res.invoice?.invoiceNumber} from Order ${order.orderNumber}.`
      );
    } catch (err: any) {
      setFeedbackError(err.message || 'Failed to generate invoice from order.');
    }
  };

  const getOrderLines = (orderId: number) =>
    orderItems.filter((item: any) => item.orderId === orderId);

  const openOrderDetail = (ord: any) => {
    setDetailOrder(ord);
    setDetailWarehouseId('');
    setConfirmCancelOrderId(null);
    setFeedbackError(null);
  };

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
  }, [detailOrder, detailWarehouseId, orderItems, warehouses, warehouseStock, products, allowNegativeStock]);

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

  const parseStatusHistory = (order: any) => {
    try {
      return JSON.parse(order?.statusHistoryJson || '[]');
    } catch {
      return [];
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 border-b border-slate-200 dark:border-slate-800/80 pb-5">
        <div>
          <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-widest text-indigo-600 dark:text-indigo-400 mb-1">
            <span>Module 05 · Multi-Item Sales Orders &amp; Fulfillment</span>
            <span>·</span>
            <span>Inventory-Safe Ledger</span>
          </div>
          <h1 className="text-2xl font-semibold text-slate-900 dark:text-white tracking-tight">
            Sales Orders &amp; Fulfillment Engine
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Build multi-SKU customer orders with server-calculated taxes, automatic stock deduction protection, and one-click invoice generation.
          </p>
        </div>

        {canCreate && (
          <button
            onClick={openOrderBuilder}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium transition-colors shadow-sm cursor-pointer self-start lg:self-auto"
          >
            <Plus className="w-4 h-4" />
            New Multi-Item Sales Order
          </button>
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

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900/70 p-4">
          <div className="text-xs text-slate-500">Total Sales Orders</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
            {orders.length}
          </div>
          <div className="text-[11px] font-mono text-slate-500 mt-1">
            {orderItems.length} total product line items
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900/70 p-4">
          <div className="text-xs text-slate-500">Gross Order Volume</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-indigo-600 dark:text-indigo-400 mt-1">
            {formatCurrency(
              orders
                .filter((o: any) => o.status !== 'cancelled')
                .reduce((acc: number, o: any) => acc + Number(o.totalAmount || 0), 0)
            )}
          </div>
          <div className="text-[11px] font-mono text-slate-500 mt-1">
            Excludes cancelled orders
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900/70 p-4">
          <div className="text-xs text-slate-500">Confirmed &amp; Processing</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-1">
            {
              orders.filter((o: any) =>
                ['confirmed', 'processing', 'completed', 'fulfilled'].includes(o.status)
              ).length
            }
          </div>
          <div className="text-[11px] font-mono text-slate-500 mt-1">
            Inventory-verified fulfillment queue
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900/70 p-4">
          <div className="text-xs text-slate-500">Stock-Deducted Orders</div>
          <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
            {orders.filter((o: any) => Boolean(o.stockDeducted)).length}
          </div>
          <div className="text-[11px] font-mono text-slate-500 mt-1">
            Protected against double stock deduction
          </div>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900/70 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(['all', 'draft', 'confirmed', 'processing', 'completed', 'cancelled'] as const).map(
            (st) => (
              <button
                key={st}
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 rounded-lg text-xs font-mono uppercase cursor-pointer ${
                  statusFilter === st
                    ? 'bg-indigo-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {st}
              </button>
            )
          )}
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search order #, customer..."
            className="pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white w-64"
          />
        </div>
      </div>

      {/* Orders Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900/70 overflow-hidden">
        {filteredOrders.length === 0 ? (
          <div className="p-12 text-center">
            <ShoppingCart className="w-8 h-8 text-indigo-500 mx-auto mb-3 opacity-80" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              No Sales Orders Found
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto mt-1">
              Create a multi-line sales order linked to your customers and inventory catalog.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 text-[11px] font-mono uppercase tracking-wider text-slate-500">
                  <th className="py-3 px-4">Order #</th>
                  <th className="py-3 px-4">Customer</th>
                  <th className="py-3 px-4">Items &amp; Stock Ledger</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Subtotal / Tax</th>
                  <th className="py-3 px-4 text-right">Order Total</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70 text-xs">
                {filteredOrders.map((ord: any) => {
                  const items = getOrderLines(ord.id);
                  return (
                    <tr
                      key={ord.id}
                      className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <td className="py-3.5 px-4 font-mono font-semibold text-indigo-600 dark:text-indigo-400">
                        {ord.orderNumber}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {ord.customerName}
                        </div>
                        <div className="text-[11px] font-mono text-slate-400">
                          {new Date(ord.createdAt).toISOString().slice(0, 10)}
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        <span className="font-mono text-slate-700 dark:text-slate-300">
                          {items.length || 1} line item(s)
                        </span>
                        <span className="mx-1.5 text-slate-300 dark:text-slate-700">·</span>
                        {ord.stockDeducted ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-mono text-emerald-600 dark:text-emerald-400">
                            <PackageCheck className="w-3 h-3" />
                            Stock Deducted
                          </span>
                        ) : (
                          <span className="text-[11px] font-mono text-slate-400">
                            No stock deduction
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded font-mono uppercase text-[11px] ${
                            ord.status === 'completed' || ord.status === 'confirmed'
                              ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                              : ord.status === 'cancelled'
                              ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                              : 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400'
                          }`}
                        >
                          {ord.status}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums text-[11px] text-slate-500">
                        Sub: {formatCurrency(ord.subtotalAmount || ord.totalAmount)}
                        <br />
                        Tax: {formatCurrency(ord.taxAmount || 0)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                        {formatCurrency(ord.totalAmount)}
                      </td>
                      <td className="py-3.5 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            onClick={() => openOrderDetail(ord)}
                            className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 text-[11px] cursor-pointer"
                          >
                            <Eye className="w-3 h-3" />
                            Details
                          </button>
                          {canEdit && ord.status !== 'cancelled' && (
                            <button
                              onClick={() => handleGenerateInvoiceFromOrder(ord)}
                              title="Generate Invoice from Order"
                              className="px-2.5 py-1 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer"
                            >
                              <FileText className="w-3 h-3" />
                              Invoice
                            </button>
                          )}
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

      {/* Multi-Line Sales Order Builder Modal */}
      {builderOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-4xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xl max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-4 mb-5">
              <div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Create Multi-Item Sales Order
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  All subtotals, discounts, GST/tax amounts, and stock deductions are verified on the server.
                </p>
              </div>
              <button onClick={() => setBuilderOpen(false)} className="text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateOrder} className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Select CRM Customer
                  </label>
                  <select
                    value={selectedCustomerId}
                    onChange={(e) => handleSelectCustomer(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                  >
                    <option value="">-- Custom / Walk-in Client --</option>
                    {customers.map((c: any) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.company || c.email})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Customer Name on Order *
                  </label>
                  <input
                    type="text"
                    required
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Customer or Company Name"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Initial Order State
                  </label>
                  <select
                    value={initialStatus}
                    onChange={(e) => {
                      const next = e.target.value as 'draft' | 'confirmed';
                      setInitialStatus(next);
                      if (next === 'draft') {
                        setSelectedWarehouseId('');
                      }
                    }}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                  >
                    <option value="confirmed">Confirmed (Deduct Stock Immediately)</option>
                    <option value="draft">Draft (Allocate Warehouse Later)</option>
                  </select>
                </div>
              </div>

              {feedbackError && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-600 dark:text-rose-300 flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{feedbackError}</span>
                </div>
              )}

              {/* Fulfillment Warehouse Selector / Notice */}
              {builderFulfillmentCheck.hasCatalogProducts && initialStatus === 'draft' && (
                <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 text-xs text-slate-600 dark:text-slate-300 flex items-start gap-2">
                  <Warehouse className="w-4 h-4 text-indigo-500 mt-0.5 shrink-0" />
                  <span>
                    Draft orders remain unallocated and do not deduct warehouse stock. You will select an active fulfillment warehouse when confirming this draft.
                  </span>
                </div>
              )}

              {builderFulfillmentCheck.hasCatalogProducts &&
                initialStatus === 'confirmed' &&
                builderFulfillmentCheck.requiresWarehouseSelection && (
                  <div className="p-3.5 rounded-xl border border-indigo-500/30 bg-indigo-500/5 space-y-2.5">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <label className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                        <Warehouse className="w-3.5 h-3.5 text-indigo-500" />
                        Fulfillment Warehouse *
                      </label>
                      <span className="text-[11px] font-mono text-slate-500">
                        Single active warehouse per order (split allocation not supported)
                      </span>
                    </div>

                    <select
                      value={selectedWarehouseId}
                      onChange={(e) => setSelectedWarehouseId(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                    >
                      <option value="">-- Select Active Fulfillment Warehouse --</option>
                      {activeWarehouses.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name} ({w.code}){w.location ? ` · ${w.location}` : ''}
                        </option>
                      ))}
                    </select>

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
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span>{builderFulfillmentCheck.error}</span>
                      </p>
                    )}
                  </div>
                )}

              {/* Line Items Table */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-mono uppercase tracking-wider text-slate-500">
                    Order Line Items
                  </label>
                  <button
                    type="button"
                    onClick={addLineRow}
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
                        <th className="p-2.5">Catalog Product (Optional)</th>
                        <th className="p-2.5">Product / Service Description *</th>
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
                              onChange={(e) => handleProductPick(index, e.target.value)}
                              className="w-full px-2 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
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
                              value={line.productName}
                              onChange={(e) =>
                                setLines((prev) =>
                                  prev.map((r, i) =>
                                    i === index ? { ...r, productName: e.target.value } : r
                                  )
                                )
                              }
                              placeholder="Product or service name"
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
                              onClick={() => removeLineRow(index)}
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

              {/* Notes & Summary */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Fulfillment &amp; Delivery Notes
                  </label>
                  <textarea
                    rows={3}
                    value={orderNotes}
                    onChange={(e) => setOrderNotes(e.target.value)}
                    placeholder="Warehouse dispatch instructions, PO reference..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                  />
                </div>

                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-1.5 text-xs">
                  <div className="flex justify-between text-slate-500">
                    <span>Subtotal:</span>
                    <span className="font-mono">{formatCurrency(liveDraftTotals.subtotal)}</span>
                  </div>
                  <div className="flex justify-between text-slate-500">
                    <span>Total Discount:</span>
                    <span className="font-mono">-{formatCurrency(liveDraftTotals.discount)}</span>
                  </div>
                  <div className="flex justify-between text-slate-500">
                    <span>Estimated GST / Tax:</span>
                    <span className="font-mono">{formatCurrency(liveDraftTotals.tax)}</span>
                  </div>
                  <div className="flex justify-between pt-2 border-t border-slate-200 dark:border-slate-800 text-sm font-bold text-slate-900 dark:text-white">
                    <span>Order Total:</span>
                    <span className="font-mono">{formatCurrency(liveDraftTotals.total)}</span>
                  </div>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setBuilderOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={
                    submitting ||
                    (initialStatus === 'confirmed' &&
                      builderFulfillmentCheck.hasCatalogProducts &&
                      !builderFulfillmentCheck.eligible)
                  }
                  className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-medium cursor-pointer"
                >
                  {submitting ? 'Creating Order...' : 'Create Sales Order'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Order Detail & Status History Modal */}
      {detailOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-3xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xl max-h-[90vh] overflow-y-auto space-y-5">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-4">
              <div>
                <span className="text-[11px] font-mono uppercase tracking-widest text-indigo-500">
                  Sales Order Record &amp; Fulfillment Audit
                </span>
                <h3 className="text-lg font-semibold text-slate-900 dark:text-white font-mono">
                  {detailOrder.orderNumber} — {detailOrder.customerName}
                </h3>
                {recordedDetailWarehouse && (
                  <div className="mt-1 inline-flex items-center gap-1.5 text-[11px] font-mono text-emerald-600 dark:text-emerald-400">
                    <Warehouse className="w-3.5 h-3.5" />
                    Fulfilled from: {recordedDetailWarehouse.name} ({recordedDetailWarehouse.code})
                  </div>
                )}
              </div>
              <button onClick={() => setDetailOrder(null)} className="text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>

            {feedbackError && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-600 dark:text-rose-300 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{feedbackError}</span>
              </div>
            )}

            {/* Warehouse Selection for Unfulfilled Draft Confirmation */}
            {canEdit &&
              !detailOrder.stockDeducted &&
              detailOrder.status !== 'cancelled' &&
              detailFulfillmentCheck?.hasCatalogProducts &&
              detailFulfillmentCheck.requiresWarehouseSelection && (
                <div className="p-3.5 rounded-xl border border-indigo-500/30 bg-indigo-500/5 space-y-2.5">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                      <Warehouse className="w-3.5 h-3.5 text-indigo-500" />
                      Fulfillment Warehouse Required to Confirm *
                    </label>
                    <span className="text-[11px] font-mono text-slate-500">
                      Single active warehouse per order (split allocation not supported)
                    </span>
                  </div>

                  <select
                    value={detailWarehouseId}
                    onChange={(e) => setDetailWarehouseId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                  >
                    <option value="">-- Select Active Fulfillment Warehouse --</option>
                    {activeWarehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} ({w.code}){w.location ? ` · ${w.location}` : ''}
                      </option>
                    ))}
                  </select>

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
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>{detailFulfillmentCheck.error}</span>
                    </p>
                  )}
                </div>
              )}

            {/* State Transition Controls */}
            {canEdit && (
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs">
                  <span className="text-slate-500 mr-2">Current State:</span>
                  <span className="font-mono font-bold uppercase text-indigo-600 dark:text-indigo-400">
                    {detailOrder.status}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {(['draft', 'confirmed', 'processing', 'completed'] as const).map((st) => {
                    const needsWhConfirmation =
                      !detailOrder.stockDeducted &&
                      ['confirmed', 'processing', 'completed'].includes(st) &&
                      Boolean(detailFulfillmentCheck?.hasCatalogProducts) &&
                      !Boolean(detailFulfillmentCheck?.eligible);
                    return (
                      <button
                        key={st}
                        disabled={detailOrder.status === st || detailOrder.status === 'cancelled' || needsWhConfirmation}
                        onClick={() => handleOrderStatusTransition(detailOrder.id, st)}
                        className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 text-[11px] font-mono uppercase hover:bg-indigo-600 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                      >
                        Mark {st}
                      </button>
                    );
                  })}

                  {detailOrder.status !== 'cancelled' && (
                    <>
                      {confirmCancelOrderId === detailOrder.id ? (
                        <button
                          onClick={() => handleOrderStatusTransition(detailOrder.id, 'cancelled')}
                          className="px-2.5 py-1 rounded bg-rose-600 text-white text-[11px] font-mono uppercase cursor-pointer"
                        >
                          Confirm Cancel &amp; Restore Stock
                        </button>
                      ) : (
                        <button
                          onClick={() => setConfirmCancelOrderId(detailOrder.id)}
                          className="px-2.5 py-1 rounded border border-rose-500/40 text-rose-500 text-[11px] font-mono uppercase cursor-pointer"
                        >
                          Cancel Order
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            )}

            {/* Line Items */}
            <div>
              <h4 className="text-xs font-mono uppercase tracking-wider text-slate-500 mb-2">
                Order Line Items
              </h4>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[10px] font-mono uppercase text-slate-500">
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
                        <td className="p-2.5 text-right font-mono">{item.quantity}</td>
                        <td className="p-2.5 text-right font-mono">
                          {formatCurrency(item.unitPrice)}
                        </td>
                        <td className="p-2.5 text-right font-mono">
                          {formatCurrency(item.discountAmount)}
                        </td>
                        <td className="p-2.5 text-right font-mono">
                          {formatCurrency(item.taxAmount)} ({item.taxRate}%)
                        </td>
                        <td className="p-2.5 text-right font-mono font-semibold">
                          {formatCurrency(item.lineTotal)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Status History */}
            <div>
              <h4 className="text-xs font-mono uppercase tracking-wider text-slate-500 mb-2">
                Order Status History
              </h4>
              <div className="space-y-1.5">
                {parseStatusHistory(detailOrder).map((h: any, idx: number) => (
                  <div
                    key={idx}
                    className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs flex items-center justify-between"
                  >
                    <div>
                      <span className="font-mono uppercase font-semibold text-indigo-500">
                        {h.status}
                      </span>
                      <span className="mx-2 text-slate-400">·</span>
                      <span className="text-slate-600 dark:text-slate-300">{h.note}</span>
                    </div>
                    <span className="font-mono text-[11px] text-slate-400">
                      {h.timestamp ? new Date(h.timestamp).toLocaleString() : ''}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
