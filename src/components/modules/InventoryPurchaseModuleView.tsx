import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Archive,
  ArrowLeftRight,
  Bell,
  Building,
  DollarSign,
  Edit3,
  Eye,
  History,
  Layers,
  Package,
  PackageCheck,
  PackageX,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Truck,
  Warehouse,
  X,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';
import { buildCsvDocument } from '../../lib/csv.ts';
import {
  getPurchaseOrderStatusActions,
  PurchaseOrderStatusAction,
} from '../../lib/endpointWiring.ts';
import {
  computeInventoryOverviewStats,
  enrichStockTransfers,
  getInventoryTransactionsCsvData,
  getLowStockAlertItems,
  getProductsCsvData,
  InventoryTransactionRecord,
  ProductRecord,
  resolveInventoryPermissions,
  StockTransferItemRecord,
  StockTransferRecord,
  WarehouseRecord,
  WarehouseStockRecord,
} from '../../lib/inventoryModule.ts';
import { CatalogStockFilter, ProductsCatalogTab } from './inventory/ProductsCatalogTab.tsx';
import { StockMovementsTab } from './inventory/StockMovementsTab.tsx';
import { WarehousesTab } from './inventory/WarehousesTab.tsx';
import { StockTransfersTab } from './inventory/StockTransfersTab.tsx';
import { CreateStockTransferModal } from './inventory/CreateStockTransferModal.tsx';
import { DispatchTransferModal } from './inventory/DispatchTransferModal.tsx';
import { ReceiveTransferModal } from './inventory/ReceiveTransferModal.tsx';
import { StockTransferDetailDrawer } from './inventory/StockTransferDetailDrawer.tsx';
import { Product360Drawer } from './inventory/Product360Drawer.tsx';
import { ProductFormModal } from './inventory/ProductFormModal.tsx';
import { StockAdjustmentModal } from './inventory/StockAdjustmentModal.tsx';
import { StockTransferModal } from './inventory/StockTransferModal.tsx';
import { WarehouseFormModal } from './inventory/WarehouseFormModal.tsx';
import { WarehouseInventoryDrawer } from './inventory/WarehouseInventoryDrawer.tsx';
import { ProductCsvImportModal } from './inventory/ProductCsvImportModal.tsx';
import {
  AlertBanner,
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  KpiCard,
  Modal,
  SkeletonLoader,
  StatusBadge,
  ToastNotification,
} from '../ui/index.ts';

type SubTab =
  | 'catalog'
  | 'alerts'
  | 'movements'
  | 'warehouses'
  | 'transfers'
  | 'suppliers'
  | 'purchase-orders';

interface PoDraftLine {
  productId: string;
  sku: string;
  productName: string;
  orderedQuantity: number;
  unitCost: string;
  discountAmount: string;
  taxRate: string;
}

export const InventoryPurchaseModuleView: React.FC = () => {
  const {
    bundle,
    activeOrg,
    userProfile,
    effectiveRole,
    loading,
    error,
    refreshWorkspace,
    setActiveModule,
    apiRequest,
    updateOrgSettings,
    formatCurrency,
  } = useWorkspace();

  const [activeTab, setActiveTab] = useState<SubTab>('catalog');
  const [catalogStockFilter, setCatalogStockFilter] = useState<CatalogStockFilter>('active');
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [feedbackSuccess, setFeedbackSuccess] = useState<string | null>(null);
  const [toast, setToast] = useState<{ tone: 'success' | 'error' | 'info' | 'warning'; message: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [syncing, setSyncing] = useState(false);

  // Derived role permissions using fail-closed inventory permission resolver
  const permissions = useMemo(
    () =>
      resolveInventoryPermissions(bundle, effectiveRole, {
        isSuperAdmin: Boolean(userProfile?.isSuperAdmin),
      }),
    [bundle, effectiveRole, userProfile?.isSuperAdmin]
  );
  const isOwnerOrAdmin = ['owner', 'admin'].includes(effectiveRole.toLowerCase().trim());

  const products: ProductRecord[] = (bundle?.products || []) as ProductRecord[];
  const warehouses: WarehouseRecord[] = (bundle?.warehouses || []) as WarehouseRecord[];
  const warehouseStock: WarehouseStockRecord[] = (bundle?.warehouseStock || []) as WarehouseStockRecord[];
  const rawStockTransfers: StockTransferRecord[] = (bundle?.stockTransfers || []) as StockTransferRecord[];
  const rawStockTransferItems: StockTransferItemRecord[] = (bundle?.stockTransferItems ||
    []) as StockTransferItemRecord[];
  const stockTransfers = useMemo(
    () => enrichStockTransfers(rawStockTransfers, rawStockTransferItems, warehouses),
    [rawStockTransfers, rawStockTransferItems, warehouses]
  );
  const inventoryTransactions: InventoryTransactionRecord[] = (bundle?.inventoryTransactions ||
    []) as InventoryTransactionRecord[];

  const suppliers = bundle?.suppliers || [];
  const purchaseOrders = bundle?.purchaseOrders || [];
  const purchaseOrderItems = bundle?.purchaseOrderItems || [];
  const goodsReceipts = bundle?.goodsReceipts || [];
  const purchaseReturns = bundle?.purchaseReturns || [];
  const supplierPayments = bundle?.supplierPayments || [];

  // --- MODAL & DRAWER STATE (Shared Overlay Manager) ---
  const [product360Id, setProduct360Id] = useState<number | null>(null);
  const [productFormOpen, setProductFormOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<ProductRecord | null>(null);

  const [stockAdjustmentOpen, setStockAdjustmentOpen] = useState(false);
  const [adjustmentTargetProduct, setAdjustmentTargetProduct] = useState<ProductRecord | null>(null);

  const [stockTransferOpen, setStockTransferOpen] = useState(false);
  const [transferTargetProduct, setTransferTargetProduct] = useState<ProductRecord | null>(null);

  // Two-stage stock transfers state
  const [createTwoStageTransferOpen, setCreateTwoStageTransferOpen] = useState(false);
  const [dispatchTransferTarget, setDispatchTransferTarget] = useState<StockTransferRecord | null>(null);
  const [receiveTransferTarget, setReceiveTransferTarget] = useState<StockTransferRecord | null>(null);
  const [detailTransferTarget, setDetailTransferTarget] = useState<StockTransferRecord | null>(null);
  const [cancelTransferTarget, setCancelTransferTarget] = useState<StockTransferRecord | null>(null);

  const [warehouseFormOpen, setWarehouseFormOpen] = useState(false);
  const [editingWarehouse, setEditingWarehouse] = useState<WarehouseRecord | null>(null);

  const [warehouseDrawerId, setWarehouseDrawerId] = useState<number | null>(null);
  const [csvImportModalOpen, setCsvImportModalOpen] = useState(false);

  const [archiveConfirmOpen, setArchiveConfirmOpen] = useState(false);
  const [pendingArchiveProduct, setPendingArchiveProduct] = useState<ProductRecord | null>(null);

  // --- SUPPLIERS & PO STATE (Preserved) ---
  const [supplierModalOpen, setSupplierModalOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<any | null>(null);
  const [supCode, setSupCode] = useState('');
  const [supName, setSupName] = useState('');
  const [supCompany, setSupCompany] = useState('');
  const [supContact, setSupContact] = useState('');
  const [supEmail, setSupEmail] = useState('');
  const [supPhone, setSupPhone] = useState('');
  const [supTaxId, setSupTaxId] = useState('');
  const [supAddress, setSupAddress] = useState('');
  const [supOpeningBalance, setSupOpeningBalance] = useState('0');
  const [supNotes, setSupNotes] = useState('');

  const [supplierProfile, setSupplierProfile] = useState<any | null>(null);
  const [supPayModalOpen, setSupPayModalOpen] = useState(false);
  const [supPaySupplierId, setSupPaySupplierId] = useState('');
  const [supPayPoId, setSupPayPoId] = useState('');
  const [supPayAmount, setSupPayAmount] = useState('');
  const [supPayMethod, setSupPayMethod] = useState('Bank Transfer / NEFT');
  const [supPayRef, setSupPayRef] = useState('');
  const [supPayNotes, setSupPayNotes] = useState('');

  const [poBuilderOpen, setPoBuilderOpen] = useState(false);
  const [poSupplierId, setPoSupplierId] = useState('');
  const [poWarehouseId, setPoWarehouseId] = useState('');
  const [poExpectedDate, setPoExpectedDate] = useState('2026-12-10');
  const [poSupplierInvoice, setPoSupplierInvoice] = useState('');
  const [poStatus, setPoStatus] = useState<'draft' | 'submitted'>('submitted');
  const [poNotes, setPoNotes] = useState('');
  const [poLines, setPoLines] = useState<PoDraftLine[]>([
    {
      productId: '',
      sku: 'SKU-RAW-100',
      productName: 'Server Rack Chassis 4U',
      orderedQuantity: 10,
      unitCost: '250',
      discountAmount: '0',
      taxRate: '18',
    },
  ]);

  const [grnPo, setGrnPo] = useState<any | null>(null);
  const [grnDeliveryNote, setGrnDeliveryNote] = useState('');
  const [grnWarehouseId, setGrnWarehouseId] = useState('');
  const [grnNotes, setGrnNotes] = useState('');
  const [grnQuantities, setGrnQuantities] = useState<Record<number, number>>({});

  const [returnPo, setReturnPo] = useState<any | null>(null);
  const [returnWarehouseId, setReturnWarehouseId] = useState('');
  const [returnReason, setReturnReason] = useState('');
  const [returnQuantities, setReturnQuantities] = useState<Record<number, number>>({});
  const [pendingPoStatusChange, setPendingPoStatusChange] = useState<{
    po: any;
    action: PurchaseOrderStatusAction;
  } | null>(null);

  // Canonical real-data Inventory KPIs & Alert Items
  const inventoryKpis = useMemo(() => {
    return computeInventoryOverviewStats(
      products,
      warehouses,
      warehouseStock,
      inventoryTransactions,
      Date.now(),
      Boolean(activeOrg?.allowNegativeStock)
    );
  }, [products, warehouses, warehouseStock, inventoryTransactions, activeOrg?.allowNegativeStock]);

  const lowStockAlertItems = useMemo(() => {
    return getLowStockAlertItems(
      products,
      warehouses,
      warehouseStock,
      Boolean(activeOrg?.allowNegativeStock)
    );
  }, [products, warehouses, warehouseStock, activeOrg?.allowNegativeStock]);

  const notifySuccess = (message: string) => {
    setFeedbackError(null);
    setFeedbackSuccess(message);
    setToast({ tone: 'success', message });
  };

  const notifyError = (message: string) => {
    setFeedbackSuccess(null);
    setFeedbackError(message);
    setToast({ tone: 'error', message });
  };

  const handleSyncInventory = async () => {
    if (!refreshWorkspace) return;
    setSyncing(true);
    try {
      await refreshWorkspace();
      notifySuccess('Inventory, warehouse balances, and stock ledger synchronized.');
    } catch (err: any) {
      notifyError(err?.message || 'Failed to synchronize inventory workspace.');
    } finally {
      setSyncing(false);
    }
  };

  // --- PRODUCT & INVENTORY ACTION HANDLERS ---

  const handleSaveProduct = async (payload: Record<string, any>, productId?: number) => {
    setFeedbackError(null);
    setFeedbackSuccess(null);
    if (productId) {
      await apiRequest(`/products/${productId}`, {
        method: 'PUT',
        body: payload,
      });
      notifySuccess(`Product '${payload.name}' updated successfully.`);
    } else {
      await apiRequest('/products', {
        method: 'POST',
        body: payload,
      });
      notifySuccess(`Product SKU '${payload.sku || payload.name}' registered successfully.`);
    }
  };

  const handleAdjustStock = async (
    productId: number,
    payload: {
      type: string;
      quantity?: number;
      newStockQuantity?: number;
      quantityDelta?: number;
      warehouseId?: number | null;
      reason: string;
      referenceNote?: string;
    }
  ) => {
    setFeedbackError(null);
    setFeedbackSuccess(null);
    const res = await apiRequest(`/products/${productId}/stock-adjustments`, {
      method: 'POST',
      body: payload,
    });
    notifySuccess(
      `Stock adjusted for '${res.product?.name || 'Product'}'. New stock balance: ${res.product?.stockQuantity} units.`
    );
  };

  const handleTransferStock = async (payload: {
    productId: number;
    fromWarehouseId: number;
    toWarehouseId: number;
    quantity: number;
    reason: string;
  }) => {
    setFeedbackError(null);
    setFeedbackSuccess(null);
    const res = await apiRequest('/warehouses/transfers', {
      method: 'POST',
      body: payload,
    });
    notifySuccess(
      `Transferred ${payload.quantity} units of '${res.product?.name || 'Product'}' successfully.`
    );
  };

  const handleSaveWarehouse = async (payload: Record<string, any>, warehouseId?: number) => {
    setFeedbackError(null);
    setFeedbackSuccess(null);
    if (warehouseId) {
      await apiRequest(`/warehouses/${warehouseId}`, {
        method: 'PUT',
        body: payload,
      });
      notifySuccess(`Warehouse '${payload.name}' updated successfully.`);
    } else {
      await apiRequest('/warehouses', {
        method: 'POST',
        body: payload,
      });
      notifySuccess(`Warehouse '${payload.name}' created successfully.`);
    }
  };

  const handleImportCsv = async (csvRawText: string) => {
    setFeedbackError(null);
    setFeedbackSuccess(null);
    const res = await apiRequest('/products/import-csv', {
      method: 'POST',
      body: { csvText: csvRawText },
    });
    setFeedbackSuccess(
      `Imported ${res.importedCount} products successfully (${res.skippedDuplicates?.length || 0} duplicate SKUs skipped).`
    );
    return res;
  };

  const handleExportProductsCsv = () => {
    const { headers, rows } = getProductsCsvData(products);
    const csvContent = buildCsvDocument(headers, rows);
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `nexora_products_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleExportTransactionsCsv = () => {
    const { headers, rows } = getInventoryTransactionsCsvData(
      inventoryTransactions,
      products,
      warehouses
    );
    const csvContent = buildCsvDocument(headers, rows);
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute(
      'download',
      `nexora_stock_ledger_${new Date().toISOString().split('T')[0]}.csv`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleArchiveToggleConfirm = async () => {
    if (!pendingArchiveProduct) return;
    const nextArchived = !pendingArchiveProduct.isArchived;
    setSubmitting(true);
    try {
      await apiRequest(`/products/${pendingArchiveProduct.id}`, {
        method: 'PUT',
        body: {
          name: pendingArchiveProduct.name,
          sku: pendingArchiveProduct.sku,
          purchasePrice: pendingArchiveProduct.purchasePrice,
          unitPrice: pendingArchiveProduct.unitPrice,
          isArchived: nextArchived,
        },
      });
      setFeedbackSuccess(
        `Product '${pendingArchiveProduct.name}' ${nextArchived ? 'archived' : 'restored'} successfully.`
      );
      setArchiveConfirmOpen(false);
      setPendingArchiveProduct(null);
    } catch (err: any) {
      setFeedbackError(err.message || 'Failed to update product archive status.');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePoStatusChangeConfirm = async () => {
    if (!pendingPoStatusChange || submitting) return;
    const { po, action } = pendingPoStatusChange;
    setSubmitting(true);
    try {
      await apiRequest(`/purchase-orders/${po.id}/status`, {
        method: 'PATCH',
        body: {
          status: action.targetStatus,
        },
      });
      notifySuccess(
        `Purchase Order ${po.poNumber} updated to ${action.targetStatus.toUpperCase()}.`
      );
      setPendingPoStatusChange(null);
    } catch (err: any) {
      notifyError(err?.message || `Unable to update Purchase Order ${po.poNumber} status.`);
    } finally {
      setSubmitting(false);
    }
  };

  const handleUploadProductImage = async (file: File): Promise<string> => {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const base64Data = (reader.result as string).split(',')[1];
          const res = await apiRequest('/storage/upload?module=products-inventory', {
            method: 'POST',
            body: {
              filename: file.name,
              mimeType: file.type || 'image/jpeg',
              base64Data,
            },
          });
          const resolvedUrl = res?.downloadUrl || res?.file?.downloadUrl;
          if (!resolvedUrl || typeof resolvedUrl !== 'string') {
            throw new Error('Storage upload did not return a valid download URL.');
          }
          resolve(resolvedUrl);
        } catch (err) {
          reject(err);
        }
      };
      reader.onerror = () => reject(new Error('Failed to read image file'));
      reader.readAsDataURL(file);
    });
  };

  // --- TWO-STAGE STOCK TRANSFERS HANDLERS ---

  const handleCreateTwoStageTransfer = async (payload: {
    fromWarehouseId: number;
    toWarehouseId: number;
    carrierName?: string;
    trackingNumber?: string;
    estimatedArrival?: string;
    notes?: string;
    items: Array<{ productId: number; requestedQuantity: number }>;
    dispatchImmediately?: boolean;
  }) => {
    const res = await apiRequest('/stock-transfers', {
      method: 'POST',
      body: payload,
      skipRefresh: Boolean(payload.dispatchImmediately),
    });
    const created = res?.transfer;
    if (payload.dispatchImmediately && created?.id) {
      await apiRequest(`/stock-transfers/${created.id}/dispatch`, {
        method: 'POST',
        body: {
          carrierName: payload.carrierName,
          trackingNumber: payload.trackingNumber,
          estimatedArrival: payload.estimatedArrival,
          notes: payload.notes,
        },
      });
      notifySuccess(`Stock transfer ${created.transferNumber} created and dispatched into transit.`);
    } else {
      notifySuccess(`Draft stock transfer ${created?.transferNumber || ''} created.`);
    }
  };

  const handleDispatchTransfer = async (
    transferId: number,
    payload: {
      carrierName?: string;
      trackingNumber?: string;
      estimatedArrival?: string;
      notes?: string;
      items: Array<{ itemId: number; productId: number; dispatchedQuantity: number }>;
    }
  ) => {
    const res = await apiRequest(`/stock-transfers/${transferId}/dispatch`, {
      method: 'POST',
      body: payload,
    });
    notifySuccess(
      `Transfer ${res?.transfer?.transferNumber || ''} dispatched. Source warehouse stock deducted.`
    );
  };

  const handleReceiveTransfer = async (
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
  ) => {
    const res = await apiRequest(`/stock-transfers/${transferId}/receive`, {
      method: 'POST',
      body: payload,
    });
    const statusLabel =
      res?.transfer?.status === 'partially_received' ? 'partially received' : 'received';
    notifySuccess(
      `Transfer ${res?.transfer?.transferNumber || ''} ${statusLabel}. Destination warehouse stock updated.`
    );
  };

  const handleCancelTransferConfirm = async () => {
    if (!cancelTransferTarget) return;
    setSubmitting(true);
    try {
      await apiRequest(`/stock-transfers/${cancelTransferTarget.id}/cancel`, {
        method: 'POST',
        body: { reason: 'Cancelled from Stock Transfers dashboard' },
      });
      notifySuccess(`Draft transfer ${cancelTransferTarget.transferNumber} cancelled.`);
      setCancelTransferTarget(null);
    } catch (err: any) {
      notifyError(err?.message || 'Failed to cancel stock transfer.');
    } finally {
      setSubmitting(false);
    }
  };

  // --- SUPPLIERS & PO HANDLERS (Preserved) ---

  const handleSaveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedbackError(null);
    setFeedbackSuccess(null);
    setSubmitting(true);
    try {
      const body = {
        supplierCode: supCode,
        name: supName,
        company: supCompany,
        contactPerson: supContact,
        email: supEmail,
        phone: supPhone,
        taxId: supTaxId,
        address: supAddress,
        outstandingBalance: Number(supOpeningBalance || 0),
        notes: supNotes,
      };
      if (editingSupplier) {
        await apiRequest(`/suppliers/${editingSupplier.id}`, {
          method: 'PUT',
          body,
        });
        setFeedbackSuccess(`Supplier '${supName}' updated.`);
      } else {
        await apiRequest('/suppliers', {
          method: 'POST',
          body,
        });
        setFeedbackSuccess(`Supplier '${supName}' added to vendor ledger.`);
      }
      setSupplierModalOpen(false);
    } catch (err: any) {
      setFeedbackError(err.message || 'Failed to save supplier.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleViewSupplierProfile = async (supplierId: number) => {
    setFeedbackError(null);
    try {
      const data = await apiRequest(`/suppliers/${supplierId}/profile`, {
        method: 'GET',
        skipRefresh: true,
      });
      setSupplierProfile(data);
    } catch (err: any) {
      setFeedbackError(err.message || 'Failed to load supplier profile.');
    }
  };

  const handleRecordSupplierPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedbackError(null);
    setFeedbackSuccess(null);
    setSubmitting(true);
    try {
      await apiRequest('/supplier-payments', {
        method: 'POST',
        body: {
          supplierId: Number(supPaySupplierId),
          purchaseOrderId: supPayPoId ? Number(supPayPoId) : null,
          amount: Number(supPayAmount),
          method: supPayMethod,
          referenceNumber: supPayRef,
          notes: supPayNotes,
        },
      });
      setFeedbackSuccess('Supplier payment recorded and outstanding balance updated.');
      setSupPayModalOpen(false);
    } catch (err: any) {
      setFeedbackError(err.message || 'Failed to record supplier payment.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreatePurchaseOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedbackError(null);
    setFeedbackSuccess(null);
    setSubmitting(true);
    try {
      await apiRequest('/purchase-orders', {
        method: 'POST',
        body: {
          supplierId: Number(poSupplierId),
          warehouseId: poWarehouseId ? Number(poWarehouseId) : null,
          expectedDate: poExpectedDate,
          supplierInvoiceNumber: poSupplierInvoice,
          status: poStatus,
          notes: poNotes,
          items: poLines.map((l) => ({
            productId: l.productId ? Number(l.productId) : null,
            sku: l.sku,
            productName: l.productName,
            orderedQuantity: Number(l.orderedQuantity),
            unitCost: Number(l.unitCost),
            discountAmount: Number(l.discountAmount || 0),
            taxRate: Number(l.taxRate || 0),
          })),
        },
      });
      setFeedbackSuccess(
        'Purchase Order created. Note: Stock will update only when Goods Receipt (GRN) is recorded.'
      );
      setPoBuilderOpen(false);
    } catch (err: any) {
      setFeedbackError(err.message || 'Failed to create Purchase Order.');
    } finally {
      setSubmitting(false);
    }
  };

  const openGrnModal = (po: any) => {
    setGrnPo(po);
    const activeWhs = warehouses.filter((w) => w.status === 'active');
    setGrnWarehouseId(
      po.warehouseId
        ? String(po.warehouseId)
        : activeWhs[0]?.id
        ? String(activeWhs[0].id)
        : ''
    );
    setGrnDeliveryNote('');
    setGrnNotes('');
    const itemsForPo = purchaseOrderItems.filter((i: any) => i.purchaseOrderId === po.id);
    const defaults: Record<number, number> = {};
    itemsForPo.forEach((i: any) => {
      defaults[i.id] = Math.max(0, Number(i.orderedQuantity || 0) - Number(i.receivedQuantity || 0));
    });
    setGrnQuantities(defaults);
  };

  const handleReceiveGrn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!grnPo) return;
    setFeedbackError(null);
    setFeedbackSuccess(null);
    setSubmitting(true);
    try {
      const itemsPayload = Object.entries(grnQuantities)
        .filter(([, qty]) => Number(qty) > 0)
        .map(([poItemId, qty]) => ({
          poItemId: Number(poItemId),
          receivedQuantity: Number(qty),
        }));

      await apiRequest(`/purchase-orders/${grnPo.id}/receive`, {
        method: 'POST',
        body: {
          warehouseId: grnWarehouseId ? Number(grnWarehouseId) : null,
          supplierDeliveryNote: grnDeliveryNote,
          notes: grnNotes,
          items: itemsPayload,
        },
      });
      setFeedbackSuccess(
        `Goods Receipt (GRN) recorded for ${grnPo.poNumber}. Stock quantities and weighted-average cost updated.`
      );
      setGrnPo(null);
    } catch (err: any) {
      setFeedbackError(err.message || 'Failed to record Goods Receipt.');
    } finally {
      setSubmitting(false);
    }
  };

  const openPurchaseReturnModal = (po: any) => {
    setReturnPo(po);
    setReturnReason('');
    const grnsForPo = goodsReceipts.filter(
      (g: any) => Number(g.purchaseOrderId) === Number(po.id) && g.warehouseId != null
    );
    const uniqueGrnWhIds = Array.from(new Set(grnsForPo.map((g: any) => Number(g.warehouseId))));
    if (uniqueGrnWhIds.length === 1) {
      setReturnWarehouseId(String(uniqueGrnWhIds[0]));
    } else if (po.warehouseId) {
      setReturnWarehouseId(String(po.warehouseId));
    } else {
      setReturnWarehouseId('');
    }
    const itemsForPo = purchaseOrderItems.filter((i: any) => i.purchaseOrderId === po.id);
    const defaults: Record<number, number> = {};
    itemsForPo.forEach((i: any) => {
      defaults[i.id] = 0;
    });
    setReturnQuantities(defaults);
  };

  const handleCreatePurchaseReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!returnPo) return;
    setFeedbackError(null);
    setFeedbackSuccess(null);
    setSubmitting(true);
    try {
      const itemsPayload = Object.entries(returnQuantities)
        .filter(([, qty]) => Number(qty) > 0)
        .map(([poItemId, qty]) => ({
          poItemId: Number(poItemId),
          returnQuantity: Number(qty),
        }));

      await apiRequest(`/purchase-orders/${returnPo.id}/returns`, {
        method: 'POST',
        body: {
          warehouseId: returnWarehouseId ? Number(returnWarehouseId) : null,
          reason: returnReason,
          items: itemsPayload,
        },
      });
      setFeedbackSuccess(
        `Purchase Return recorded against ${returnPo.poNumber}. Stock deducted and supplier balance credited.`
      );
      setReturnPo(null);
    } catch (err: any) {
      setFeedbackError(err.message || 'Failed to record Purchase Return.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading && !bundle) {
    return (
      <div className="space-y-6">
        <SkeletonLoader rows={6} />
      </div>
    );
  }

  if (error && !bundle) {
    return (
      <ErrorState
        title="Unable to load inventory workspace"
        message={error}
        onRetry={refreshWorkspace ? () => void refreshWorkspace() : undefined}
      />
    );
  }

  if (!permissions.canView) {
    return (
      <ErrorState
        title="Products & Inventory Access Restricted"
        message="Your current workspace role does not have permission to view products, warehouses, or stock movements. Contact a workspace administrator to request access."
      />
    );
  }

  return (
    <div className="space-y-6">
      {/* Module Header */}
      <div className="flex flex-col gap-4 border-b border-slate-200 pb-5 lg:flex-row lg:items-center lg:justify-between dark:border-slate-800">
        <div className="min-w-0">
          <div className="mb-1 flex items-center gap-2 text-xs font-medium text-indigo-600 dark:text-indigo-400">
            <Package className="h-3.5 w-3.5 shrink-0" />
            <span>Catalog, Warehouses &amp; Stock Ledger</span>
          </div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Products &amp; Inventory
          </h1>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Real-time SKU catalog, multi-warehouse stock allocations, movement ledger, and reorder
            alerts for {activeOrg?.name || 'your workspace'}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {typeof refreshWorkspace === 'function' && (
            <Button
              variant="secondary"
              size="sm"
              loading={syncing}
              leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
              onClick={handleSyncInventory}
            >
              Sync Inventory
            </Button>
          )}

          {permissions.canCreate && (
            <Button
              variant="primary"
              size="sm"
              leftIcon={<Plus className="h-3.5 w-3.5" />}
              onClick={() => {
                setEditingProduct(null);
                setProductFormOpen(true);
              }}
            >
              Add Product
            </Button>
          )}

          {isOwnerOrAdmin && (
            <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-slate-100 px-3 py-1.5 text-xs dark:border-slate-800 dark:bg-slate-900">
              <input
                type="checkbox"
                checked={Boolean(activeOrg?.allowNegativeStock)}
                onChange={(e) =>
                  updateOrgSettings({ allowNegativeStock: e.target.checked })
                    .then(() =>
                      notifySuccess(
                        e.target.checked
                          ? 'Negative stock override enabled for workspace.'
                          : 'Strict stock enforcement enabled.'
                      )
                    )
                    .catch((err) => notifyError(err.message))
                }
                className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              <span className="font-medium text-slate-700 dark:text-slate-300">
                Allow Negative Stock
              </span>
            </label>
          )}
        </div>
      </div>

      {/* Real-Data Inventory KPI Grid (8 Cards) */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          label="Total Products"
          value={inventoryKpis.totalProducts}
          subtext={`${inventoryKpis.activeProducts} active · ${inventoryKpis.archivedCount} archived`}
          icon={<Package className="h-4 w-4 text-slate-400" />}
          onClick={() => {
            setActiveTab('catalog');
            setCatalogStockFilter('all');
          }}
          tooltip="View all products including archived SKUs"
        />

        <KpiCard
          label="Active Products"
          value={inventoryKpis.activeProducts}
          subtext={`${inventoryKpis.healthyCount} healthy stock`}
          icon={<PackageCheck className="h-4 w-4 text-emerald-500" />}
          onClick={() => {
            setActiveTab('catalog');
            setCatalogStockFilter('active');
          }}
          tooltip="View active catalog products"
        />

        <KpiCard
          label="Low Stock"
          value={inventoryKpis.lowStockCount}
          subtext="At or below reorder threshold"
          icon={<AlertTriangle className="h-4 w-4 text-amber-500" />}
          onClick={() => setActiveTab('alerts')}
          tooltip="Review low-stock replenishment alerts"
        />

        <KpiCard
          label="Out of Stock"
          value={inventoryKpis.outOfStockCount}
          subtext="Zero or negative available units"
          icon={<PackageX className="h-4 w-4 text-rose-500" />}
          onClick={() => setActiveTab('alerts')}
          tooltip="Review out-of-stock alerts"
        />

        <KpiCard
          label="Total Stock Units"
          value={inventoryKpis.totalUnitsOnHand.toLocaleString()}
          subtext={`${inventoryKpis.totalUnitsAvailable.toLocaleString()} avail · ${inventoryKpis.totalUnitsReserved.toLocaleString()} reserved`}
          icon={<Layers className="h-4 w-4 text-indigo-500" />}
          onClick={() => {
            setActiveTab('catalog');
            setCatalogStockFilter('active');
          }}
        />

        <KpiCard
          label="Inventory Valuation"
          value={formatCurrency(inventoryKpis.totalCostValuation)}
          subtext={`Retail: ${formatCurrency(inventoryKpis.totalRetailValuation)}`}
          icon={<DollarSign className="h-4 w-4 text-emerald-500" />}
        />

        <KpiCard
          label="Total Warehouses"
          value={inventoryKpis.totalWarehouses}
          subtext={`${inventoryKpis.activeWarehouses} active fulfillment`}
          icon={<Warehouse className="h-4 w-4 text-violet-500" />}
          onClick={() => setActiveTab('warehouses')}
          tooltip="View warehouses & stock transfers"
        />

        <KpiCard
          label="Recent Movements (7d)"
          value={inventoryKpis.recentMovements7d}
          subtext={`${inventoryKpis.totalMovements} total ledger entries`}
          icon={<Activity className="h-4 w-4 text-cyan-500" />}
          onClick={() => setActiveTab('movements')}
          tooltip="Open stock movement ledger"
        />
      </div>

      {/* Real Inventory Reorder Alert Banner */}
      {(inventoryKpis.outOfStockCount > 0 || inventoryKpis.lowStockCount > 0) && (
        <AlertBanner
          tone={inventoryKpis.outOfStockCount > 0 ? 'error' : 'warning'}
          title="Stock Replenishment Attention Needed"
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setActiveTab('alerts')}
            >
              Review Alerts ({lowStockAlertItems.length})
            </Button>
          }
        >
          {inventoryKpis.outOfStockCount > 0 &&
            `${inventoryKpis.outOfStockCount} product(s) out of stock`}
          {inventoryKpis.outOfStockCount > 0 && inventoryKpis.lowStockCount > 0 && ' · '}
          {inventoryKpis.lowStockCount > 0 &&
            `${inventoryKpis.lowStockCount} product(s) at or below configured reorder level`}
        </AlertBanner>
      )}

      {/* Sub-Navigation Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto border-b border-slate-200 pb-3 dark:border-slate-800">
        {[
          { id: 'catalog', label: 'Product Catalog', icon: Package },
          {
            id: 'alerts',
            label:
              lowStockAlertItems.length > 0
                ? `Low Stock & Alerts (${lowStockAlertItems.length})`
                : 'Low Stock & Alerts',
            icon: AlertTriangle,
          },
          { id: 'movements', label: 'Stock Movements', icon: History },
          { id: 'warehouses', label: 'Warehouses', icon: Warehouse },
          {
            id: 'transfers',
            label:
              stockTransfers.filter((t) =>
                ['in_transit', 'dispatched', 'partially_received'].includes(
                  String(t.status || '').toLowerCase()
                )
              ).length > 0
                ? `Stock Transfers (${
                    stockTransfers.filter((t) =>
                      ['in_transit', 'dispatched', 'partially_received'].includes(
                        String(t.status || '').toLowerCase()
                      )
                    ).length
                  } in transit)`
                : 'Stock Transfers',
            icon: ArrowLeftRight,
          },
          { id: 'suppliers', label: 'Suppliers', icon: Building },
          { id: 'purchase-orders', label: 'Purchase Orders', icon: Truck },
        ].map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setActiveTab(t.id as SubTab);
                setFeedbackError(null);
                setFeedbackSuccess(null);
              }}
              className={`min-h-[40px] inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                active
                  ? 'bg-indigo-600 text-white shadow-sm'
                  : 'border border-slate-200 bg-white text-slate-600 hover:border-indigo-500/40 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300'
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* Feedback Alerts */}
      {feedbackError && (
        <AlertBanner tone="error" onDismiss={() => setFeedbackError(null)}>
          {feedbackError}
        </AlertBanner>
      )}

      {feedbackSuccess && (
        <AlertBanner tone="success" onDismiss={() => setFeedbackSuccess(null)}>
          {feedbackSuccess}
        </AlertBanner>
      )}

      {/* =====================================================================
          TAB 1: PRODUCT CATALOG & VALUATION
      ===================================================================== */}
      {activeTab === 'catalog' && (
        <ProductsCatalogTab
          products={products}
          warehouses={warehouses}
          warehouseStock={warehouseStock}
          permissions={permissions}
          allowNegativeStock={Boolean(activeOrg?.allowNegativeStock)}
          externalStockStatus={catalogStockFilter}
          onExternalStockStatusChange={setCatalogStockFilter}
          formatCurrency={formatCurrency}
          onOpenCreateModal={() => {
            setEditingProduct(null);
            setProductFormOpen(true);
          }}
          onOpenCsvModal={() => setCsvImportModalOpen(true)}
          onExportCsv={handleExportProductsCsv}
          onViewProduct360={(prod) => setProduct360Id(prod.id)}
          onEditProduct={(prod) => {
            setEditingProduct(prod);
            setProductFormOpen(true);
          }}
          onAdjustStock={(prod) => {
            setAdjustmentTargetProduct(prod);
            setStockAdjustmentOpen(true);
          }}
          onArchiveToggle={(prod) => {
            setPendingArchiveProduct(prod);
            setArchiveConfirmOpen(true);
          }}
        />
      )}

      {/* =====================================================================
          TAB 2: LOW STOCK & INVENTORY ALERTS
      ===================================================================== */}
      {activeTab === 'alerts' && (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Low Stock &amp; Replenishment Alerts
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Active SKUs calculated from configured product reorder thresholds and available
                stock (on-hand minus reserved).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setCatalogStockFilter(
                    inventoryKpis.outOfStockCount > 0 ? 'out_of_stock' : 'low_stock'
                  );
                  setActiveTab('catalog');
                }}
              >
                Filter in Catalog
              </Button>
              {typeof setActiveModule === 'function' && (
                <Button
                  variant="ghost"
                  size="sm"
                  leftIcon={<Bell className="h-3.5 w-3.5" />}
                  onClick={() => setActiveModule('notifications')}
                >
                  Notifications Center
                </Button>
              )}
            </div>
          </div>

          {lowStockAlertItems.length === 0 ? (
            <EmptyState
              title="No active stock alerts"
              description="All active products currently exceed their configured reorder thresholds."
              action={
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setCatalogStockFilter('active');
                    setActiveTab('catalog');
                  }}
                >
                  Back to Product Catalog
                </Button>
              }
            />
          ) : (
            <>
              <div className="hidden overflow-hidden rounded-xl border border-slate-200 bg-white lg:block dark:border-slate-800 dark:bg-slate-900">
                <div className="w-full overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
                        <th className="px-4 py-3">Product &amp; SKU</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3 text-right">Available / On Hand</th>
                        <th className="px-4 py-3 text-right">Threshold</th>
                        <th className="px-4 py-3 text-right">Shortfall</th>
                        <th className="px-4 py-3">Warehouse Breakdown</th>
                        <th className="px-4 py-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {lowStockAlertItems.map((item) => {
                        const prod = item.product;
                        const onHand = Number(prod.stockQuantity) || 0;
                        return (
                          <tr
                            key={prod.id}
                            className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                          >
                            <td className="px-4 py-3">
                              <button
                                type="button"
                                onClick={() => setProduct360Id(prod.id)}
                                className="text-left font-semibold text-slate-900 hover:text-indigo-600 dark:text-white dark:hover:text-indigo-400 cursor-pointer"
                              >
                                {prod.name}
                              </button>
                              <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                {prod.sku} · {prod.category || 'General'}
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              <StatusBadge tone={item.status === 'out_of_stock' ? 'error' : 'warning'}>
                                {item.status === 'out_of_stock' ? 'Out of Stock' : 'Low Stock'}
                              </StatusBadge>
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums">
                              <span
                                className={`font-bold ${
                                  item.availableStock <= 0
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : 'text-amber-600 dark:text-amber-400'
                                }`}
                              >
                                {item.availableStock}
                              </span>
                              <span className="text-slate-400"> / {onHand}</span>
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums text-slate-600 dark:text-slate-300">
                              {item.reorderLevel !== null ? item.reorderLevel : 'Not set'}
                            </td>
                            <td className="px-4 py-3 text-right font-mono tabular-nums font-semibold text-rose-600 dark:text-rose-400">
                              {item.shortfall > 0 ? `${item.shortfall} units` : '—'}
                            </td>
                            <td className="px-4 py-3">
                              {item.warehouseBreakdowns.length === 0 ? (
                                <span className="text-[11px] text-slate-400">
                                  No warehouse allocations
                                </span>
                              ) : (
                                <div className="space-y-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                                  {item.warehouseBreakdowns.map((wb) => (
                                    <div key={wb.warehouseId} className="font-mono tabular-nums">
                                      {wb.warehouseCode}: {wb.availableQuantity} avail ({wb.quantity} on hand)
                                    </div>
                                  ))}
                                </div>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right">
                              <div className="inline-flex items-center justify-end gap-1.5">
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  leftIcon={<Eye className="h-3.5 w-3.5" />}
                                  onClick={() => setProduct360Id(prod.id)}
                                >
                                  Details
                                </Button>
                                {permissions.canEdit && (
                                  <Button
                                    variant="secondary"
                                    size="sm"
                                    leftIcon={<SlidersHorizontal className="h-3.5 w-3.5" />}
                                    onClick={() => {
                                      setAdjustmentTargetProduct(prod);
                                      setStockAdjustmentOpen(true);
                                    }}
                                  >
                                    Adjust Stock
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
              </div>

              <div className="grid grid-cols-1 gap-3 lg:hidden">
                {lowStockAlertItems.map((item) => {
                  const prod = item.product;
                  return (
                    <div
                      key={prod.id}
                      className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 dark:border-slate-800 dark:bg-slate-900"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-semibold text-sm text-slate-900 dark:text-white">
                            {prod.name}
                          </div>
                          <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            {prod.sku}
                          </div>
                        </div>
                        <StatusBadge tone={item.status === 'out_of_stock' ? 'error' : 'warning'}>
                          {item.status === 'out_of_stock' ? 'Out of Stock' : 'Low Stock'}
                        </StatusBadge>
                      </div>

                      <div className="grid grid-cols-3 gap-2 rounded-lg bg-slate-50 p-2.5 text-xs dark:bg-slate-950/60">
                        <div>
                          <div className="text-[11px] text-slate-400">Available</div>
                          <div className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                            {item.availableStock}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-slate-400">Threshold</div>
                          <div className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {item.reorderLevel !== null ? item.reorderLevel : 'Not set'}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] text-slate-400">Shortfall</div>
                          <div className="font-mono font-semibold tabular-nums text-rose-600 dark:text-rose-400">
                            {item.shortfall > 0 ? `${item.shortfall}` : '—'}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-end gap-2">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setProduct360Id(prod.id)}
                        >
                          Product 360°
                        </Button>
                        {permissions.canEdit && (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => {
                              setAdjustmentTargetProduct(prod);
                              setStockAdjustmentOpen(true);
                            }}
                          >
                            Adjust Stock
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}

      {/* =====================================================================
          TAB 3: STOCK MOVEMENTS LEDGER
      ===================================================================== */}
      {activeTab === 'movements' && (
        <StockMovementsTab
          transactions={inventoryTransactions}
          products={products}
          warehouses={warehouses}
          formatCurrency={formatCurrency}
          onExportCsv={handleExportTransactionsCsv}
          onOpenAdjustmentModal={() => {
            setAdjustmentTargetProduct(null);
            setStockAdjustmentOpen(true);
          }}
          onViewProduct360={(prod) => setProduct360Id(prod.id)}
          onNavigateToSalesOrders={
            typeof setActiveModule === 'function'
              ? () => setActiveModule('sales-orders')
              : undefined
          }
          canCreateAdjustment={permissions.canEdit}
        />
      )}

      {/* =====================================================================
          TAB 4: WAREHOUSES & STOCK TRANSFERS
      ===================================================================== */}
      {activeTab === 'warehouses' && (
        <WarehousesTab
          warehouses={warehouses}
          products={products}
          warehouseStock={warehouseStock}
          permissions={permissions}
          formatCurrency={formatCurrency}
          onOpenCreateWarehouse={() => {
            setEditingWarehouse(null);
            setWarehouseFormOpen(true);
          }}
          onOpenTransferModal={() => {
            setTransferTargetProduct(null);
            setStockTransferOpen(true);
          }}
          onViewWarehouseDetails={(wh) => setWarehouseDrawerId(wh.id)}
          onEditWarehouse={(wh) => {
            setEditingWarehouse(wh);
            setWarehouseFormOpen(true);
          }}
        />
      )}

      {/* =====================================================================
          TAB 4B: TWO-STAGE INTER-WAREHOUSE STOCK TRANSFERS
      ===================================================================== */}
      {activeTab === 'transfers' && (
        <StockTransfersTab
          transfers={stockTransfers}
          warehouses={warehouses}
          permissions={permissions}
          onOpenCreateTransfer={() => setCreateTwoStageTransferOpen(true)}
          onViewTransfer={(transfer) => setDetailTransferTarget(transfer)}
          onOpenDispatch={(transfer) => setDispatchTransferTarget(transfer)}
          onOpenReceive={(transfer) => setReceiveTransferTarget(transfer)}
          onCancelTransfer={(transfer) => setCancelTransferTarget(transfer)}
        />
      )}

      {/* =====================================================================
          TAB 5: SUPPLIERS & VENDOR PAYABLES (PRESERVED)
      ===================================================================== */}
      {activeTab === 'suppliers' && (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
              Supplier Directory & Accounts Payable Balances
            </h3>
            {permissions.canCreate && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSupPaySupplierId(suppliers[0]?.id ? String(suppliers[0].id) : '');
                    setSupPayPoId('');
                    setSupPayAmount('');
                    setSupPayRef(`SPAY-${Date.now().toString().slice(-5)}`);
                    setSupPayModalOpen(true);
                  }}
                  className="min-h-[40px] rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-500 whitespace-nowrap"
                >
                  Record Vendor Payment
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingSupplier(null);
                    setSupCode(`SUP-${Date.now().toString().slice(-4)}`);
                    setSupName('');
                    setSupCompany('');
                    setSupContact('');
                    setSupEmail('');
                    setSupPhone('');
                    setSupTaxId('');
                    setSupAddress('');
                    setSupOpeningBalance('0');
                    setSupNotes('');
                    setSupplierModalOpen(true);
                  }}
                  className="min-h-[40px] rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-500 whitespace-nowrap"
                >
                  + Add Supplier
                </button>
              </div>
            )}
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="overflow-x-auto w-full">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] text-slate-500 dark:border-slate-800">
                  <th className="px-4 py-3">Code / Name</th>
                  <th className="px-4 py-3">Company</th>
                  <th className="px-4 py-3">Contact</th>
                  <th className="px-4 py-3">Tax / GST ID</th>
                  <th className="px-4 py-3 text-right">Outstanding Balance</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {suppliers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      No suppliers registered yet.
                    </td>
                  </tr>
                ) : (
                  suppliers.map((s: any) => (
                    <tr key={s.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/50">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900 dark:text-white">{s.name}</div>
                        <div className="font-mono text-[11px] text-slate-400">{s.supplierCode}</div>
                      </td>
                      <td className="px-4 py-3">{s.company || '—'}</td>
                      <td className="px-4 py-3">
                        <div>{s.contactPerson || '—'}</div>
                        <div className="text-[11px] text-slate-400">{s.email || s.phone || ''}</div>
                      </td>
                      <td className="px-4 py-3 font-mono">{s.taxId || '—'}</td>
                      <td className="px-4 py-3 text-right font-mono font-semibold">
                        {formatCurrency(s.outstandingBalance)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => handleViewSupplierProfile(s.id)}
                            className="rounded p-1 text-slate-400 hover:text-slate-600"
                            title="View 360 Profile"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </button>
                          {permissions.canEdit && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingSupplier(s);
                                setSupCode(s.supplierCode);
                                setSupName(s.name);
                                setSupCompany(s.company || '');
                                setSupContact(s.contactPerson || '');
                                setSupEmail(s.email || '');
                                setSupPhone(s.phone || '');
                                setSupTaxId(s.taxId || '');
                                setSupAddress(s.address || '');
                                setSupOpeningBalance(String(s.outstandingBalance || 0));
                                setSupNotes(s.notes || '');
                                setSupplierModalOpen(true);
                              }}
                              className="rounded p-1 text-slate-400 hover:text-slate-600"
                              title="Edit Supplier"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
            </div>
          </div>

          {/* Supplier 360 Detail View if loaded */}
          {supplierProfile && (
            <div className="space-y-4 rounded-xl border border-indigo-200 bg-indigo-50/20 p-5 dark:border-indigo-900 dark:bg-indigo-950/20">
              <div className="flex items-center justify-between border-b border-indigo-100 pb-3 dark:border-indigo-900">
                <div>
                  <span className="font-mono text-xs uppercase text-indigo-600 dark:text-indigo-400">
                    Vendor 360° Profile
                  </span>
                  <h4 className="font-display text-base font-bold text-slate-900 dark:text-white">
                    {supplierProfile.supplier?.name} ({supplierProfile.supplier?.supplierCode})
                  </h4>
                </div>
                <button
                  type="button"
                  onClick={() => setSupplierProfile(null)}
                  className="text-slate-400 hover:text-slate-600"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-4 text-xs sm:grid-cols-4">
                <div className="rounded-lg bg-white p-3 dark:bg-slate-900">
                  <span className="text-slate-400">Total Invoiced:</span>
                  <p className="mt-0.5 font-bold text-slate-900 dark:text-white">
                    {formatCurrency(supplierProfile.metrics?.totalPurchasedAmount || 0)}
                  </p>
                </div>
                <div className="rounded-lg bg-white p-3 dark:bg-slate-900">
                  <span className="text-slate-400">Total Paid:</span>
                  <p className="mt-0.5 font-bold text-emerald-600 dark:text-emerald-400">
                    {formatCurrency(supplierProfile.metrics?.totalPaidAmount || 0)}
                  </p>
                </div>
                <div className="rounded-lg bg-white p-3 dark:bg-slate-900">
                  <span className="text-slate-400">Current Outstanding:</span>
                  <p className="mt-0.5 font-bold text-rose-600 dark:text-rose-400">
                    {formatCurrency(supplierProfile.supplier?.outstandingBalance || 0)}
                  </p>
                </div>
                <div className="rounded-lg bg-white p-3 dark:bg-slate-900">
                  <span className="text-slate-400">Total POs:</span>
                  <p className="mt-0.5 font-bold text-slate-900 dark:text-white">
                    {supplierProfile.purchaseOrders?.length || 0}
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          TAB 5: PURCHASE ORDERS, GRN & RETURNS (PRESERVED)
      ===================================================================== */}
      {activeTab === 'purchase-orders' && (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
              Procurement Orders & Inbound Goods Receipts
            </h3>
            {permissions.canCreate && (
              <button
                type="button"
                onClick={() => {
                  const activeWhs = warehouses.filter((w) => w.status === 'active');
                  setPoSupplierId(suppliers[0]?.id ? String(suppliers[0].id) : '');
                  setPoWarehouseId(activeWhs[0]?.id ? String(activeWhs[0].id) : '');
                  setPoSupplierInvoice('');
                  setPoNotes('');
                  setPoBuilderOpen(true);
                }}
                className="min-h-[40px] self-start sm:self-auto rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-500 whitespace-nowrap"
              >
                + Create Purchase Order
              </button>
            )}
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="overflow-x-auto w-full">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] text-slate-500 dark:border-slate-800">
                  <th className="px-4 py-3">PO Number</th>
                  <th className="px-4 py-3">Supplier</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Total Amount</th>
                  <th className="px-4 py-3 text-right">Balance Due</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {purchaseOrders.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      No purchase orders issued yet.
                    </td>
                  </tr>
                ) : (
                  purchaseOrders.map((po: any) => {
                    const sup = suppliers.find((s: any) => s.id === po.supplierId);
                    const itemsForPo = purchaseOrderItems.filter(
                      (i: any) => i.purchaseOrderId === po.id
                    );
                    const totalRec = itemsForPo.reduce(
                      (sum: number, it: any) => sum + Number(it.receivedQuantity || 0),
                      0
                    );
                    const totalRet = itemsForPo.reduce(
                      (sum: number, it: any) => sum + Number(it.returnedQuantity || 0),
                      0
                    );

                    const statusActions = permissions.canEdit
                      ? getPurchaseOrderStatusActions(po.status, totalRec)
                      : [];

                    return (
                      <tr key={po.id} className="hover:bg-slate-50/50 dark:hover:bg-slate-800/50">
                        <td className="px-4 py-3">
                          <span className="font-mono font-bold text-slate-900 dark:text-white">
                            {po.poNumber}
                          </span>
                          <span className="block text-[11px] text-slate-400">
                            {new Date(po.createdAt).toLocaleDateString()}
                          </span>
                        </td>
                        <td className="px-4 py-3">{sup?.name || `Supplier #${po.supplierId}`}</td>
                        <td className="px-4 py-3">
                          <span
                            className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                              po.status === 'received'
                                ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                : po.status === 'partially_received'
                                ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                                : po.status === 'submitted'
                                ? 'bg-sky-500/10 text-sky-600 dark:text-sky-400'
                                : po.status === 'cancelled'
                                ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                                : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                            }`}
                          >
                            {po.status?.toUpperCase()}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-bold">
                          {formatCurrency(po.totalAmount)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-semibold text-rose-600 dark:text-rose-400">
                          {formatCurrency(po.balanceDue)}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            {statusActions.map((act) => (
                              <button
                                key={act.targetStatus}
                                type="button"
                                disabled={submitting}
                                onClick={() => setPendingPoStatusChange({ po, action: act })}
                                className={`rounded px-2.5 py-1 text-[11px] font-semibold disabled:opacity-50 cursor-pointer ${
                                  act.danger
                                    ? 'bg-rose-500/10 text-rose-600 hover:bg-rose-500/20 dark:text-rose-400'
                                    : 'bg-sky-600 text-white hover:bg-sky-500'
                                }`}
                              >
                                {act.label}
                              </button>
                            ))}
                            {permissions.canEdit &&
                              po.status !== 'received' &&
                              po.status !== 'cancelled' && (
                                <button
                                  type="button"
                                  onClick={() => openGrnModal(po)}
                                  className="rounded bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500 cursor-pointer"
                                >
                                  Receive (GRN)
                                </button>
                              )}
                            {permissions.canEdit && totalRec > totalRet && (
                              <button
                                type="button"
                                onClick={() => openPurchaseReturnModal(po)}
                                className="rounded bg-amber-500/10 px-2 py-1 text-[11px] font-medium text-amber-600 hover:bg-amber-500/20 dark:text-amber-400 cursor-pointer"
                              >
                                Return
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
            </div>
          </div>

          {/* GRN Modal (Shared Overlay Manager) */}
          <Modal
            isOpen={Boolean(grnPo)}
            onClose={() => setGrnPo(null)}
            title={`Record Goods Receipt Note (GRN)${grnPo ? ` — ${grnPo.poNumber}` : ''}`}
            subtitle="Receive ordered quantities into physical warehouse inventory"
            size="lg"
          >
            {grnPo && (
              <form onSubmit={handleReceiveGrn} className="space-y-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-500">
                      Supplier Delivery Note / Challan
                    </label>
                    <input
                      type="text"
                      value={grnDeliveryNote}
                      onChange={(e) => setGrnDeliveryNote(e.target.value)}
                      placeholder="e.g. DN-88412"
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-500">
                      Destination Warehouse
                    </label>
                    <select
                      value={grnWarehouseId}
                      onChange={(e) => setGrnWarehouseId(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
                    >
                      <option value="">Global / Central</option>
                      {warehouses
                        .filter((w) => w.status === 'active')
                        .map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.code} — {w.name}
                          </option>
                        ))}
                    </select>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="text-xs font-semibold">
                    Enter Actual Quantities Received Now:
                  </div>
                  {purchaseOrderItems
                    .filter((i: any) => i.purchaseOrderId === grnPo.id)
                    .map((item: any) => {
                      const rem = Math.max(0, item.orderedQuantity - item.receivedQuantity);
                      return (
                        <div
                          key={item.id}
                          className="flex items-center justify-between rounded-lg bg-slate-50 p-2.5 text-xs dark:bg-slate-900"
                        >
                          <div>
                            <div className="font-semibold">{item.productName}</div>
                            <div className="text-[11px] text-slate-500">
                              Ordered: {item.orderedQuantity} · Received: {item.receivedQuantity} ·
                              Remaining: {rem}
                            </div>
                          </div>
                          <input
                            type="number"
                            min={0}
                            max={rem}
                            value={grnQuantities[item.id] ?? rem}
                            onChange={(e) =>
                              setGrnQuantities({
                                ...grnQuantities,
                                [item.id]: Number(e.target.value),
                              })
                            }
                            className="w-24 rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-800"
                          />
                        </div>
                      );
                    })}
                </div>

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setGrnPo(null)}
                    className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
                  >
                    Confirm GRN & Update Stock
                  </button>
                </div>
              </form>
            )}
          </Modal>

          {/* Purchase Return Modal (Shared Overlay Manager) */}
          <Modal
            isOpen={Boolean(returnPo)}
            onClose={() => setReturnPo(null)}
            title={`Record Purchase Return${returnPo ? ` — ${returnPo.poNumber}` : ''}`}
            subtitle="Deduct returned goods from warehouse inventory and credit supplier balance"
            size="lg"
          >
            {returnPo && (
              <form onSubmit={handleCreatePurchaseReturn} className="space-y-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-500">
                      Mandatory Return Reason *
                    </label>
                    <input
                      type="text"
                      required
                      minLength={3}
                      value={returnReason}
                      onChange={(e) => setReturnReason(e.target.value)}
                      placeholder="e.g. Defective batch / Transit damage"
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-500">
                      Source Warehouse (Debit)
                    </label>
                    <select
                      value={returnWarehouseId}
                      onChange={(e) => setReturnWarehouseId(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
                    >
                      <option value="">Central / Unallocated</option>
                      {warehouses
                        .filter((w) => w.status === 'active')
                        .map((w) => (
                          <option key={w.id} value={w.id}>
                            {w.code} — {w.name}
                          </option>
                        ))}
                    </select>
                  </div>
                </div>

                <div className="space-y-2">
                  {purchaseOrderItems
                    .filter((i: any) => i.purchaseOrderId === returnPo.id)
                    .map((item: any) => {
                      const maxRet = Math.max(0, item.receivedQuantity - item.returnedQuantity);
                      return (
                        <div
                          key={item.id}
                          className="flex items-center justify-between rounded-lg bg-slate-50 p-2.5 text-xs dark:bg-slate-900"
                        >
                          <div>
                            <div className="font-semibold">{item.productName}</div>
                            <div className="text-[11px] text-slate-500">
                              Received: {item.receivedQuantity} · Returnable: {maxRet}
                            </div>
                          </div>
                          <input
                            type="number"
                            min={0}
                            max={maxRet}
                            value={returnQuantities[item.id] ?? 0}
                            onChange={(e) =>
                              setReturnQuantities({
                                ...returnQuantities,
                                [item.id]: Number(e.target.value),
                              })
                            }
                            className="w-24 rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-800"
                          />
                        </div>
                      );
                    })}
                </div>

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setReturnPo(null)}
                    className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-500"
                  >
                    Confirm Purchase Return
                  </button>
                </div>
              </form>
            )}
          </Modal>

          {/* PO Builder Modal (Shared Overlay Manager) */}
          <Modal
            isOpen={poBuilderOpen}
            onClose={() => setPoBuilderOpen(false)}
            title="Create New Purchase Order (PO)"
            subtitle="Issue an inbound procurement order to a registered supplier"
            size="xl"
          >
            <form onSubmit={handleCreatePurchaseOrder} className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] text-slate-500">Supplier *</label>
                  <select
                    required
                    value={poSupplierId}
                    onChange={(e) => setPoSupplierId(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
                  >
                    <option value="">Select Supplier...</option>
                    {suppliers.map((s: any) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.company || s.supplierCode})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-slate-500">
                    Target Warehouse
                  </label>
                  <select
                    value={poWarehouseId}
                    onChange={(e) => setPoWarehouseId(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
                  >
                    <option value="">Central / Global</option>
                    {warehouses
                      .filter((w) => w.status === 'active')
                      .map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.code} — {w.name}
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              <div className="space-y-3">
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span>Order Line Items</span>
                  <button
                    type="button"
                    onClick={() =>
                      setPoLines([
                        ...poLines,
                        {
                          productId: '',
                          sku: `SKU-ITEM-${poLines.length + 1}`,
                          productName: '',
                          orderedQuantity: 1,
                          unitCost: '100',
                          discountAmount: '0',
                          taxRate: '18',
                        },
                      ])
                    }
                    className="text-xs text-indigo-600 hover:underline"
                  >
                    + Add Line Item
                  </button>
                </div>

                {poLines.map((line, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-1 gap-2 rounded-lg bg-slate-50 p-2.5 text-xs sm:grid-cols-12 dark:bg-slate-900"
                  >
                    <input
                      type="text"
                      placeholder="Product Name *"
                      required
                      value={line.productName}
                      onChange={(e) => {
                        const updated = [...poLines];
                        updated[idx].productName = e.target.value;
                        setPoLines(updated);
                      }}
                      className="rounded border border-slate-200 bg-white px-2 py-1.5 sm:col-span-5 dark:border-slate-800 dark:bg-slate-800"
                    />
                    <input
                      type="number"
                      placeholder="Qty"
                      min={1}
                      required
                      value={line.orderedQuantity}
                      onChange={(e) => {
                        const updated = [...poLines];
                        updated[idx].orderedQuantity = Number(e.target.value);
                        setPoLines(updated);
                      }}
                      className="rounded border border-slate-200 bg-white px-2 py-1.5 font-mono sm:col-span-2 dark:border-slate-800 dark:bg-slate-800"
                    />
                    <input
                      type="number"
                      placeholder="Cost"
                      min={0}
                      step="0.01"
                      required
                      value={line.unitCost}
                      onChange={(e) => {
                        const updated = [...poLines];
                        updated[idx].unitCost = e.target.value;
                        setPoLines(updated);
                      }}
                      className="rounded border border-slate-200 bg-white px-2 py-1.5 font-mono sm:col-span-3 dark:border-slate-800 dark:bg-slate-800"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (poLines.length > 1) {
                          setPoLines(poLines.filter((_, i) => i !== idx));
                        }
                      }}
                      className="flex items-center justify-center rounded border border-slate-200 py-1.5 text-slate-400 hover:text-rose-500 sm:col-span-2 sm:border-transparent sm:py-0 dark:border-slate-800"
                      aria-label="Remove line item"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPoBuilderOpen(false)}
                  className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
                >
                  Issue Purchase Order
                </button>
              </div>
            </form>
          </Modal>
        </div>
      )}

      {/* =====================================================================
          SHARED OVERLAY MANAGER MODALS & DRAWERS
      ===================================================================== */}

      {/* Product 360° Drawer */}
      <Product360Drawer
        isOpen={product360Id !== null}
        onClose={() => setProduct360Id(null)}
        productId={product360Id}
        products={products}
        warehouses={warehouses}
        warehouseStock={warehouseStock}
        transactions={inventoryTransactions}
        permissions={permissions}
        allowNegativeStock={Boolean(activeOrg?.allowNegativeStock)}
        formatCurrency={formatCurrency}
        onEditProduct={(prod) => {
          setEditingProduct(prod);
          setProductFormOpen(true);
        }}
        onAdjustStock={(prod) => {
          setAdjustmentTargetProduct(prod);
          setStockAdjustmentOpen(true);
        }}
        onArchiveToggle={(prod) => {
          setPendingArchiveProduct(prod);
          setArchiveConfirmOpen(true);
        }}
        onTransferStock={(prod) => {
          setTransferTargetProduct(prod);
          setStockTransferOpen(true);
        }}
        onNavigateToSalesOrders={
          typeof setActiveModule === 'function'
            ? () => setActiveModule('sales-orders')
            : undefined
        }
      />

      {/* Product Form Modal (Create / Edit) */}
      <ProductFormModal
        isOpen={productFormOpen}
        onClose={() => {
          setProductFormOpen(false);
          setEditingProduct(null);
        }}
        product={editingProduct}
        existingProducts={products}
        warehouses={warehouses}
        defaultTaxRate={activeOrg?.defaultTaxRate || '18'}
        onSave={handleSaveProduct}
        onUploadImage={handleUploadProductImage}
      />

      {/* Stock Adjustment Modal */}
      <StockAdjustmentModal
        isOpen={stockAdjustmentOpen}
        onClose={() => {
          setStockAdjustmentOpen(false);
          setAdjustmentTargetProduct(null);
        }}
        products={products}
        warehouses={warehouses}
        warehouseStock={warehouseStock}
        initialProduct={adjustmentTargetProduct}
        allowNegativeStock={Boolean(activeOrg?.allowNegativeStock)}
        onSave={handleAdjustStock}
      />

      {/* Stock Transfer Modal (Quick Single-Item Transfer) */}
      <StockTransferModal
        isOpen={stockTransferOpen}
        onClose={() => {
          setStockTransferOpen(false);
          setTransferTargetProduct(null);
        }}
        products={products}
        warehouses={warehouses}
        warehouseStock={warehouseStock}
        initialProduct={transferTargetProduct}
        allowNegativeStock={Boolean(activeOrg?.allowNegativeStock)}
        onTransfer={handleTransferStock}
      />

      {/* Two-Stage Stock Transfer Modals & Detail Drawer */}
      <CreateStockTransferModal
        isOpen={createTwoStageTransferOpen}
        onClose={() => setCreateTwoStageTransferOpen(false)}
        products={products}
        warehouses={warehouses}
        warehouseStock={warehouseStock}
        allowNegativeStock={Boolean(activeOrg?.allowNegativeStock)}
        onCreateTransfer={handleCreateTwoStageTransfer}
      />

      <DispatchTransferModal
        isOpen={Boolean(dispatchTransferTarget)}
        onClose={() => setDispatchTransferTarget(null)}
        transfer={dispatchTransferTarget}
        warehouseStock={warehouseStock}
        allowNegativeStock={Boolean(activeOrg?.allowNegativeStock)}
        onConfirmDispatch={handleDispatchTransfer}
      />

      <ReceiveTransferModal
        isOpen={Boolean(receiveTransferTarget)}
        onClose={() => setReceiveTransferTarget(null)}
        transfer={receiveTransferTarget}
        onConfirmReceive={handleReceiveTransfer}
      />

      <StockTransferDetailDrawer
        isOpen={Boolean(detailTransferTarget)}
        onClose={() => setDetailTransferTarget(null)}
        transfer={
          detailTransferTarget
            ? stockTransfers.find((t) => t.id === detailTransferTarget.id) || detailTransferTarget
            : null
        }
        transactions={inventoryTransactions}
        permissions={permissions}
        formatCurrency={formatCurrency}
        onOpenDispatch={(transfer) => setDispatchTransferTarget(transfer)}
        onOpenReceive={(transfer) => setReceiveTransferTarget(transfer)}
        onCancelTransfer={(transfer) => setCancelTransferTarget(transfer)}
      />

      <ConfirmDialog
        isOpen={Boolean(cancelTransferTarget)}
        onClose={() => {
          if (!submitting) setCancelTransferTarget(null);
        }}
        onConfirm={handleCancelTransferConfirm}
        title={
          cancelTransferTarget
            ? `Cancel Draft Transfer ${cancelTransferTarget.transferNumber}?`
            : 'Cancel Stock Transfer'
        }
        description="Only draft transfers that have not yet been dispatched can be cancelled. No warehouse stock levels will be modified."
        confirmLabel="Cancel Transfer"
        cancelLabel="Keep Draft"
        danger
        loading={submitting}
      />

      {/* Warehouse Form Modal (Create / Edit) */}
      <WarehouseFormModal
        isOpen={warehouseFormOpen}
        onClose={() => {
          setWarehouseFormOpen(false);
          setEditingWarehouse(null);
        }}
        warehouse={editingWarehouse}
        onSave={handleSaveWarehouse}
      />

      {/* Warehouse Inventory Details Drawer */}
      <WarehouseInventoryDrawer
        isOpen={warehouseDrawerId !== null}
        onClose={() => setWarehouseDrawerId(null)}
        warehouseId={warehouseDrawerId}
        warehouses={warehouses}
        products={products}
        warehouseStock={warehouseStock}
        permissions={permissions}
        formatCurrency={formatCurrency}
        onEditWarehouse={(wh) => {
          setEditingWarehouse(wh);
          setWarehouseFormOpen(true);
        }}
        onAdjustProductStock={(prod) => {
          setAdjustmentTargetProduct(prod);
          setStockAdjustmentOpen(true);
        }}
        onTransferStock={(prod) => {
          setTransferTargetProduct(prod);
          setStockTransferOpen(true);
        }}
        onViewProduct360={(prod) => setProduct360Id(prod.id)}
      />

      {/* Product Batch CSV Import Modal */}
      <ProductCsvImportModal
        isOpen={csvImportModalOpen}
        onClose={() => setCsvImportModalOpen(false)}
        onImport={handleImportCsv}
      />

      {/* Confirm Dialog for Archive / Restore */}
      <ConfirmDialog
        isOpen={archiveConfirmOpen}
        onClose={() => {
          setArchiveConfirmOpen(false);
          setPendingArchiveProduct(null);
        }}
        onConfirm={handleArchiveToggleConfirm}
        title={
          pendingArchiveProduct?.isArchived
            ? `Restore '${pendingArchiveProduct?.name}'?`
            : `Archive '${pendingArchiveProduct?.name}'?`
        }
        description={
          pendingArchiveProduct?.isArchived
            ? `This will restore product SKU '${pendingArchiveProduct?.sku}' back to the active catalog and enable inventory operations.`
            : `Are you sure you want to archive product SKU '${pendingArchiveProduct?.sku}'? It will be hidden from the active catalog and order creation.`
        }
        confirmLabel={pendingArchiveProduct?.isArchived ? 'Restore Product' : 'Archive Product'}
        cancelLabel="Cancel"
        danger={!pendingArchiveProduct?.isArchived}
        loading={submitting}
      />

      {/* Confirm Dialog for Purchase Order Status Transitions */}
      <ConfirmDialog
        isOpen={Boolean(pendingPoStatusChange)}
        onClose={() => {
          if (!submitting) setPendingPoStatusChange(null);
        }}
        onConfirm={handlePoStatusChangeConfirm}
        title={
          pendingPoStatusChange
            ? `${pendingPoStatusChange.action.confirmLabel}: ${pendingPoStatusChange.po.poNumber}`
            : 'Update Purchase Order Status'
        }
        description={
          pendingPoStatusChange?.action.targetStatus === 'cancelled'
            ? `Cancel Purchase Order ${pendingPoStatusChange.po.poNumber}? Cancelled orders clear their unpaid balance and cannot receive goods.`
            : `Submit Purchase Order ${pendingPoStatusChange?.po.poNumber || ''} to the supplier for fulfillment?`
        }
        confirmLabel={pendingPoStatusChange?.action.confirmLabel || 'Confirm'}
        cancelLabel="Back"
        danger={Boolean(pendingPoStatusChange?.action.danger)}
        loading={submitting}
      />

      {/* Supplier Modal (Shared Overlay Manager) */}
      <Modal
        isOpen={supplierModalOpen}
        onClose={() => setSupplierModalOpen(false)}
        title={editingSupplier ? `Edit Supplier: ${editingSupplier.name}` : 'New Supplier Profile'}
        subtitle="Register or update supplier details in the accounts payable ledger"
        size="md"
      >
        <form onSubmit={handleSaveSupplier} className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <input
              type="text"
              required
              value={supCode}
              onChange={(e) => setSupCode(e.target.value)}
              placeholder="Supplier Code *"
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
            />
            <input
              type="text"
              required
              value={supName}
              onChange={(e) => setSupName(e.target.value)}
              placeholder="Supplier Name *"
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <input
              type="email"
              value={supEmail}
              onChange={(e) => setSupEmail(e.target.value)}
              placeholder="Email"
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
            />
            <input
              type="text"
              value={supTaxId}
              onChange={(e) => setSupTaxId(e.target.value)}
              placeholder="GST / Tax ID"
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
            />
          </div>
          <input
            type="text"
            value={supAddress}
            onChange={(e) => setSupAddress(e.target.value)}
            placeholder="Address"
            className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
          />
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setSupplierModalOpen(false)}
              className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
            >
              Save Supplier
            </button>
          </div>
        </form>
      </Modal>

      {/* Supplier Payment Modal (Shared Overlay Manager) */}
      <Modal
        isOpen={supPayModalOpen}
        onClose={() => setSupPayModalOpen(false)}
        title="Record Supplier Payment"
        subtitle="Settle vendor accounts payable balance with a tracked payment reference"
        size="md"
      >
        <form onSubmit={handleRecordSupplierPayment} className="space-y-3">
          <select
            required
            value={supPaySupplierId}
            onChange={(e) => setSupPaySupplierId(e.target.value)}
            className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
          >
            <option value="">Select Supplier...</option>
            {suppliers.map((s: any) => (
              <option key={s.id} value={s.id}>
                {s.name} (Payable: {formatCurrency(s.outstandingBalance)})
              </option>
            ))}
          </select>
          <input
            type="number"
            step="0.01"
            required
            value={supPayAmount}
            onChange={(e) => setSupPayAmount(e.target.value)}
            placeholder="Payment Amount *"
            className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
          />
          <input
            type="text"
            required
            value={supPayRef}
            onChange={(e) => setSupPayRef(e.target.value)}
            placeholder="Unique Reference / UTR Number *"
            className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-slate-800 dark:bg-slate-900"
          />
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setSupPayModalOpen(false)}
              className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
            >
              Record Disbursal
            </button>
          </div>
        </form>
      </Modal>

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
