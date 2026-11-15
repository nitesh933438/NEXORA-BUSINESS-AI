import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowLeftRight,
  Boxes,
  Building,
  CheckCircle2,
  ClipboardCheck,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  History,
  Layers,
  Package,
  PackageCheck,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Truck,
  Upload,
  Warehouse,
  X,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext.tsx';

type SubTab = 'catalog' | 'movements' | 'warehouses' | 'suppliers' | 'purchase-orders';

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
  const { bundle, activeOrg, effectiveRole, apiRequest, updateOrgSettings, formatCurrency } =
    useWorkspace();

  const [activeTab, setActiveTab] = useState<SubTab>('catalog');
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [feedbackSuccess, setFeedbackSuccess] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const canCreate = ['owner', 'admin', 'manager'].includes(effectiveRole);
  const canEdit = ['owner', 'admin', 'manager'].includes(effectiveRole);
  const isOwnerOrAdmin = ['owner', 'admin'].includes(effectiveRole);

  const products = bundle?.products || [];
  const warehouses = bundle?.warehouses || [];
  const warehouseStock = bundle?.warehouseStock || [];
  const inventoryTransactions = bundle?.inventoryTransactions || [];
  const suppliers = bundle?.suppliers || [];
  const purchaseOrders = bundle?.purchaseOrders || [];
  const purchaseOrderItems = bundle?.purchaseOrderItems || [];
  const goodsReceipts = bundle?.goodsReceipts || [];
  const purchaseReturns = bundle?.purchaseReturns || [];
  const supplierPayments = bundle?.supplierPayments || [];

  // --- SUBTAB 1: PRODUCT CATALOG STATE ---
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [stockFilter, setStockFilter] = useState<
    'active' | 'low_stock' | 'out_of_stock' | 'archived'
  >('active');
  const [page, setPage] = useState(1);
  const pageSize = 10;

  const [productModalOpen, setProductModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<any | null>(null);
  const [prodSku, setProdSku] = useState('');
  const [prodBarcode, setProdBarcode] = useState('');
  const [prodName, setProdName] = useState('');
  const [prodCategory, setProdCategory] = useState('Hardware & Devices');
  const [prodDescription, setProdDescription] = useState('');
  const [prodImageUrl, setProdImageUrl] = useState('');
  const [prodPurchasePrice, setProdPurchasePrice] = useState('0');
  const [prodUnitPrice, setProdUnitPrice] = useState('0');
  const [prodTaxRate, setProdTaxRate] = useState(String(activeOrg?.defaultTaxRate || '18'));
  const [prodStockQuantity, setProdStockQuantity] = useState('0');
  const [prodReservedQuantity, setProdReservedQuantity] = useState('0');
  const [prodReorderLevel, setProdReorderLevel] = useState('10');
  const [prodWarehouseId, setProdWarehouseId] = useState('');

  const [csvModalOpen, setCsvModalOpen] = useState(false);
  const [csvText, setCsvText] = useState(
    'sku,barcode,name,category,purchasePrice,unitPrice,taxRate,stockQuantity,reorderLevel\nSKU-EDGE-900,890112233,Nexora Edge Router Pro,Hardware,450,799,18,25,5\nSKU-SENS-210,890112244,Industrial IoT Telemetry Sensor,IoT,85,149,18,60,15'
  );

  // --- SUBTAB 2: STOCK ADJUSTMENT STATE ---
  const [adjProductId, setAdjProductId] = useState('');
  const [adjType, setAdjType] = useState<'in' | 'out' | 'adjustment' | 'reserve' | 'release_reserve'>('in');
  const [adjQuantity, setAdjQuantity] = useState('10');
  const [adjUnitCost, setAdjUnitCost] = useState('');
  const [adjWarehouseId, setAdjWarehouseId] = useState('');
  const [adjReason, setAdjReason] = useState('');
  const [txTypeFilter, setTxTypeFilter] = useState('all');

  // --- SUBTAB 3: WAREHOUSES & TRANSFERS STATE ---
  const [whCode, setWhCode] = useState('');
  const [whName, setWhName] = useState('');
  const [whLocation, setWhLocation] = useState('');
  const [whManager, setWhManager] = useState('');
  const [whIsDefault, setWhIsDefault] = useState(false);

  const [transferProductId, setTransferProductId] = useState('');
  const [transferFromWh, setTransferFromWh] = useState('');
  const [transferToWh, setTransferToWh] = useState('');
  const [transferQty, setTransferQty] = useState('5');
  const [transferReason, setTransferReason] = useState('Regional fulfillment rebalancing');

  // --- SUBTAB 4: SUPPLIERS & PAYMENTS STATE ---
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

  // --- SUBTAB 5: PURCHASE ORDERS, GRN & RETURNS STATE ---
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

  // GRN Modal State
  const [grnPo, setGrnPo] = useState<any | null>(null);
  const [grnDeliveryNote, setGrnDeliveryNote] = useState('');
  const [grnWarehouseId, setGrnWarehouseId] = useState('');
  const [grnNotes, setGrnNotes] = useState('');
  const [grnQuantities, setGrnQuantities] = useState<Record<number, number>>({});

  // Purchase Return Modal State
  const [returnPo, setReturnPo] = useState<any | null>(null);
  const [returnReason, setReturnReason] = useState('');
  const [returnQuantities, setReturnQuantities] = useState<Record<number, number>>({});

  // Computed Inventory KPIs
  const inventoryMetrics = useMemo(() => {
    const activeProds = products.filter((p: any) => !p.isArchived);
    let totalOnHand = 0;
    let totalReserved = 0;
    let totalAvailable = 0;
    let lowStockCount = 0;
    let outOfStockCount = 0;
    let totalValuationCost = 0;
    let totalRetailValue = 0;

    for (const p of activeProds) {
      const onHand = Number(p.stockQuantity || 0);
      const reserved = Number(p.reservedQuantity || 0);
      const avail = onHand - reserved;
      const cost = Number(p.purchasePrice || 0);
      const price = Number(p.unitPrice || 0);

      totalOnHand += onHand;
      totalReserved += reserved;
      totalAvailable += avail;
      if (avail <= 0) outOfStockCount++;
      else if (avail <= Number(p.reorderLevel || 0)) lowStockCount++;

      if (onHand > 0) {
        totalValuationCost += onHand * cost;
        totalRetailValue += onHand * price;
      }
    }

    return {
      activeCount: activeProds.length,
      totalOnHand,
      totalReserved,
      totalAvailable,
      lowStockCount,
      outOfStockCount,
      totalValuationCost,
      totalRetailValue,
    };
  }, [products]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    products.forEach((p: any) => {
      if (p.category) set.add(p.category);
    });
    return Array.from(set);
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter((p: any) => {
      const avail = Number(p.stockQuantity || 0) - Number(p.reservedQuantity || 0);
      if (stockFilter === 'archived') {
        if (!p.isArchived) return false;
      } else {
        if (p.isArchived) return false;
        if (stockFilter === 'out_of_stock' && avail > 0) return false;
        if (stockFilter === 'low_stock' && (avail <= 0 || avail > Number(p.reorderLevel || 0)))
          return false;
      }

      if (categoryFilter !== 'all' && p.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        (p.name || '').toLowerCase().includes(q) ||
        (p.sku || '').toLowerCase().includes(q) ||
        (p.barcode || '').toLowerCase().includes(q) ||
        (p.category || '').toLowerCase().includes(q)
      );
    });
  }, [products, searchQuery, categoryFilter, stockFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredProducts.length / pageSize));
  const paginatedProducts = filteredProducts.slice((page - 1) * pageSize, page * pageSize);

  const openCreateProductModal = () => {
    setEditingProduct(null);
    setProdSku(`SKU-${Math.floor(10000 + Math.random() * 90000)}`);
    setProdBarcode('');
    setProdName('');
    setProdCategory('Hardware & Devices');
    setProdDescription('');
    setProdImageUrl('');
    setProdPurchasePrice('0');
    setProdUnitPrice('0');
    setProdTaxRate(String(activeOrg?.defaultTaxRate || '18'));
    setProdStockQuantity('0');
    setProdReservedQuantity('0');
    setProdReorderLevel('10');
    setProdWarehouseId(warehouses[0]?.id ? String(warehouses[0].id) : '');
    setProductModalOpen(true);
  };

  const openEditProductModal = (prod: any) => {
    setEditingProduct(prod);
    setProdSku(prod.sku || '');
    setProdBarcode(prod.barcode || '');
    setProdName(prod.name || '');
    setProdCategory(prod.category || 'General');
    setProdDescription(prod.description || '');
    setProdImageUrl(prod.imageUrl || '');
    setProdPurchasePrice(String(prod.purchasePrice ?? '0'));
    setProdUnitPrice(String(prod.unitPrice ?? '0'));
    setProdTaxRate(String(prod.taxRate ?? '0'));
    setProdStockQuantity(String(prod.stockQuantity ?? '0'));
    setProdReservedQuantity(String(prod.reservedQuantity ?? '0'));
    setProdReorderLevel(String(prod.reorderLevel ?? '10'));
    setProductModalOpen(true);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedbackError(null);
    setFeedbackSuccess(null);
    setSubmitting(true);
    try {
      const payload = {
        sku: prodSku,
        barcode: prodBarcode,
        name: prodName,
        category: prodCategory,
        description: prodDescription,
        imageUrl: prodImageUrl,
        purchasePrice: Number(prodPurchasePrice),
        unitPrice: Number(prodUnitPrice),
        taxRate: Number(prodTaxRate),
        stockQuantity: Number(prodStockQuantity),
        reservedQuantity: Number(prodReservedQuantity),
        reorderLevel: Number(prodReorderLevel),
        warehouseId: prodWarehouseId ? Number(prodWarehouseId) : null,
      };
      if (editingProduct) {
        await apiRequest(`/products/${editingProduct.id}`, {
          method: 'PUT',
          body: payload,
        });
        setFeedbackSuccess(`Product '${prodName}' updated.`);
      } else {
        await apiRequest('/products', {
          method: 'POST',
          body: payload,
        });
        setFeedbackSuccess(`Product '${prodName}' created with immutable stock ledger entry.`);
      }
      setProductModalOpen(false);
    } catch (err: any) {
      setFeedbackError(err.message || 'Failed to save product.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleArchiveProduct = async (prod: any) => {
    setFeedbackError(null);
    setFeedbackSuccess(null);
    try {
      await apiRequest(`/products/${prod.id}`, {
        method: 'PUT',
        body: {
          name: prod.name,
          sku: prod.sku,
          unitPrice: prod.unitPrice,
          isArchived: !prod.isArchived,
        },
      });
      setFeedbackSuccess(
        `Product '${prod.name}' ${prod.isArchived ? 'restored to active catalog' : 'archived'}.`
      );
    } catch (err: any) {
      setFeedbackError(err.message || 'Failed to update archive status.');
    }
  };

  const handleExportProductsCsv = () => {
    const headers = [
      'SKU',
      'Barcode',
      'Name',
      'Category',
      'PurchasePrice',
      'SellingPrice',
      'TaxRate',
      'StockOnHand',
      'ReservedQty',
      'AvailableQty',
      'ReorderLevel',
    ];
    const rows = filteredProducts.map((p: any) => {
      const avail = Number(p.stockQuantity || 0) - Number(p.reservedQuantity || 0);
      return [
        `"${(p.sku || '').replace(/"/g, '""')}"`,
        `"${(p.barcode || '').replace(/"/g, '""')}"`,
        `"${(p.name || '').replace(/"/g, '""')}"`,
        `"${(p.category || '').replace(/"/g, '""')}"`,
        p.purchasePrice || '0.00',
        p.unitPrice || '0.00',
        p.taxRate || '0.00',
        p.stockQuantity || 0,
        p.reservedQuantity || 0,
        avail,
        p.reorderLevel || 10,
      ].join(',');
    });
    const csv = [headers.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `nexora-inventory-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportProductsCsv = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedbackError(null);
    setFeedbackSuccess(null);
    setSubmitting(true);
    try {
      const lines = csvText
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length < 2) throw new Error('Include a header row and at least one product row.');
      const headers = lines[0].split(',').map((h) => h.trim());
      const parsedRows = lines.slice(1).map((line) => {
        const cols = line.split(',').map((c) => c.trim());
        const obj: Record<string, any> = {};
        headers.forEach((h, i) => {
          obj[h] = cols[i] ?? '';
        });
        return obj;
      });

      const res = await apiRequest('/products/import-csv', {
        method: 'POST',
        body: { rows: parsedRows },
      });
      setFeedbackSuccess(
        `Imported ${res.importedCount} products (${res.skippedDuplicates?.length || 0} duplicates skipped).`
      );
      setCsvModalOpen(false);
    } catch (err: any) {
      setFeedbackError(err.message || 'CSV import failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStockAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjProductId) {
      setFeedbackError('Select a product to adjust.');
      return;
    }
    setFeedbackError(null);
    setFeedbackSuccess(null);
    setSubmitting(true);
    try {
      const qtyNum = Number(adjQuantity);
      await apiRequest(`/products/${adjProductId}/stock-adjustments`, {
        method: 'POST',
        body: {
          type: adjType,
          quantity: qtyNum,
          quantityDelta: qtyNum,
          unitCost: adjUnitCost !== '' ? Number(adjUnitCost) : undefined,
          warehouseId: adjWarehouseId ? Number(adjWarehouseId) : null,
          reason: adjReason,
        },
      });
      setFeedbackSuccess('Stock movement recorded in inventory_transactions.');
      setAdjReason('');
    } catch (err: any) {
      setFeedbackError(err.message || 'Stock adjustment failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateWarehouse = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedbackError(null);
    setFeedbackSuccess(null);
    setSubmitting(true);
    try {
      await apiRequest('/warehouses', {
        method: 'POST',
        body: {
          code: whCode,
          name: whName,
          location: whLocation,
          managerName: whManager,
          isDefault: whIsDefault,
        },
      });
      setFeedbackSuccess(`Warehouse '${whName}' created.`);
      setWhCode('');
      setWhName('');
      setWhLocation('');
      setWhManager('');
    } catch (err: any) {
      setFeedbackError(err.message || 'Failed to create warehouse.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleWarehouseTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedbackError(null);
    setFeedbackSuccess(null);
    setSubmitting(true);
    try {
      await apiRequest('/warehouses/transfers', {
        method: 'POST',
        body: {
          productId: Number(transferProductId),
          fromWarehouseId: Number(transferFromWh),
          toWarehouseId: Number(transferToWh),
          quantity: Number(transferQty),
          reason: transferReason,
        },
      });
      setFeedbackSuccess('Inter-warehouse stock transfer completed and logged.');
    } catch (err: any) {
      setFeedbackError(err.message || 'Warehouse stock transfer failed.');
    } finally {
      setSubmitting(false);
    }
  };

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
    setGrnWarehouseId(po.warehouseId ? String(po.warehouseId) : warehouses[0]?.id ? String(warehouses[0].id) : '');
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

  return (
    <div className="space-y-6">
      {/* Module Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
        <div>
          <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-violet-600 dark:text-violet-400 mb-1">
            <Boxes className="w-3.5 h-3.5" />
            <span>Phase 3 · Inventory, Multi-Warehouse & Procurement Engine</span>
          </div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Products, Inventory & Purchase Management
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Real-time SKU valuation ({activeOrg?.costingMethod || 'WEIGHTED_AVERAGE'}), mandatory-reason stock ledger, multi-location warehouses, and GRN-verified purchase orders.
          </p>
        </div>

        {isOwnerOrAdmin && (
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(activeOrg?.allowNegativeStock)}
                onChange={(e) =>
                  updateOrgSettings({ allowNegativeStock: e.target.checked }).catch((err) =>
                    setFeedbackError(err.message)
                  )
                }
                className="rounded border-slate-300 text-violet-600 focus:ring-violet-500"
              />
              <span className="font-medium text-slate-700 dark:text-slate-300">
                Allow Negative Stock
              </span>
            </label>
          </div>
        )}
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Active SKUs / Available Units
          </div>
          <div className="font-display text-xl font-bold text-slate-900 dark:text-white mt-1">
            {inventoryMetrics.activeCount} SKUs · {inventoryMetrics.totalAvailable} avail
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            On-hand: {inventoryMetrics.totalOnHand} · Reserved: {inventoryMetrics.totalReserved}
          </div>
        </div>

        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Inventory Cost Valuation
          </div>
          <div className="font-display text-xl font-bold text-emerald-600 dark:text-emerald-400 mt-1">
            {formatCurrency(inventoryMetrics.totalValuationCost)}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            Retail Value: {formatCurrency(inventoryMetrics.totalRetailValue)}
          </div>
        </div>

        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Stock Health Alerts
          </div>
          <div className="font-display text-xl font-bold text-amber-600 dark:text-amber-400 mt-1">
            {inventoryMetrics.lowStockCount} Low · {inventoryMetrics.outOfStockCount} Out
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            {warehouses.length} Warehouse Location(s)
          </div>
        </div>

        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Suppliers & Payables
          </div>
          <div className="font-display text-xl font-bold text-slate-900 dark:text-white mt-1">
            {formatCurrency(
              suppliers.reduce((s: number, sup: any) => s + Number(sup.outstandingBalance || 0), 0)
            )}
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            {suppliers.length} Active Suppliers
          </div>
        </div>

        <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Purchase Orders & GRNs
          </div>
          <div className="font-display text-xl font-bold text-violet-600 dark:text-violet-400 mt-1">
            {purchaseOrders.length} POs · {goodsReceipts.length} GRNs
          </div>
          <div className="text-[11px] text-slate-400 mt-1">
            {purchaseReturns.length} Purchase Returns
          </div>
        </div>
      </div>

      {/* Sub-Navigation Bar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
        {[
          { id: 'catalog', label: '1. Product Catalog & Valuation', icon: Package },
          { id: 'movements', label: '2. Stock Adjustments & Ledger', icon: History },
          { id: 'warehouses', label: '3. Warehouses & Transfers', icon: Warehouse },
          { id: 'suppliers', label: '4. Suppliers & Payables', icon: Building },
          { id: 'purchase-orders', label: '5. Purchase Orders, GRN & Returns', icon: Truck },
        ].map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => {
                setActiveTab(t.id as SubTab);
                setFeedbackError(null);
                setFeedbackSuccess(null);
              }}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                active
                  ? 'bg-violet-600 text-white'
                  : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:border-violet-500/40'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {feedbackError && (
        <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-600 dark:text-rose-300 flex items-center justify-between">
          <span>{feedbackError}</span>
          <button onClick={() => setFeedbackError(null)} className="text-rose-400 hover:text-rose-200">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {feedbackSuccess && (
        <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-600 dark:text-emerald-300 flex items-center justify-between">
          <span>{feedbackSuccess}</span>
          <button
            onClick={() => setFeedbackSuccess(null)}
            className="text-emerald-400 hover:text-emerald-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* =====================================================================
          TAB 1: PRODUCT CATALOG & VALUATION
      ===================================================================== */}
      {activeTab === 'catalog' && (
        <div className="space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1">
              <div className="relative flex-1 min-w-[220px] max-w-sm">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Search SKU, barcode, product name..."
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white focus:outline-none focus:border-violet-500"
                />
              </div>

              <select
                value={categoryFilter}
                onChange={(e) => {
                  setCategoryFilter(e.target.value);
                  setPage(1);
                }}
                className="px-3 py-2 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200"
              >
                <option value="all">All Categories</option>
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>

              <select
                value={stockFilter}
                onChange={(e) => {
                  setStockFilter(e.target.value as any);
                  setPage(1);
                }}
                className="px-3 py-2 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200"
              >
                <option value="active">Active Catalog</option>
                <option value="low_stock">Low Stock Alerts</option>
                <option value="out_of_stock">Out of Stock</option>
                <option value="archived">Archived SKUs</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={handleExportProductsCsv}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-violet-500/40 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export CSV</span>
              </button>
              {canCreate && (
                <>
                  <button
                    onClick={() => setCsvModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 hover:border-violet-500/40 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Import CSV</span>
                  </button>
                  <button
                    onClick={openCreateProductModal}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-violet-600 hover:bg-violet-500 text-white cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>+ New Product SKU</span>
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 bg-slate-50/60 dark:bg-slate-900/50">
                    <th className="py-3 px-4">SKU / Barcode</th>
                    <th className="py-3 px-4">Product & Category</th>
                    <th className="py-3 px-4 text-right">Purchase Cost</th>
                    <th className="py-3 px-4 text-right">Selling Price</th>
                    <th className="py-3 px-4 text-right">Tax %</th>
                    <th className="py-3 px-4 text-right">On Hand / Reserved</th>
                    <th className="py-3 px-4 text-right">Available</th>
                    <th className="py-3 px-4 text-right">Valuation</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                  {paginatedProducts.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-10 text-center text-slate-500">
                        No products match the current filter. Create a product SKU or import via CSV.
                      </td>
                    </tr>
                  ) : (
                    paginatedProducts.map((p: any) => {
                      const onHand = Number(p.stockQuantity || 0);
                      const reserved = Number(p.reservedQuantity || 0);
                      const avail = onHand - reserved;
                      const reorder = Number(p.reorderLevel || 10);
                      const isOut = avail <= 0;
                      const isLow = avail > 0 && avail <= reorder;
                      const valuation = Math.max(0, onHand) * Number(p.purchasePrice || 0);

                      return (
                        <tr
                          key={p.id}
                          className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                        >
                          <td className="py-3 px-4 font-mono">
                            <div className="font-semibold text-slate-900 dark:text-white">
                              {p.sku}
                            </div>
                            {p.barcode && (
                              <div className="text-[10px] text-slate-400">BC: {p.barcode}</div>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-semibold text-slate-900 dark:text-white">
                              {p.name}
                            </div>
                            <div className="text-[11px] text-slate-500">{p.category}</div>
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-slate-600 dark:text-slate-300">
                            {formatCurrency(p.purchasePrice || 0)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono font-semibold text-slate-900 dark:text-white">
                            {formatCurrency(p.unitPrice || 0)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono text-slate-500">
                            {Number(p.taxRate || 0).toFixed(1)}%
                          </td>
                          <td className="py-3 px-4 text-right font-mono">
                            <span className="text-slate-900 dark:text-white">{onHand}</span>
                            <span className="text-slate-400"> / {reserved} res</span>
                          </td>
                          <td className="py-3 px-4 text-right">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded font-mono text-[11px] font-semibold ${
                                isOut
                                  ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                                  : isLow
                                  ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                                  : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                              }`}
                            >
                              {avail} {isOut ? '(OUT)' : isLow ? '(LOW)' : ''}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right font-mono font-medium text-slate-900 dark:text-white">
                            {formatCurrency(valuation)}
                          </td>
                          <td className="py-3 px-4 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              {canEdit && (
                                <>
                                  <button
                                    onClick={() => {
                                      setAdjProductId(String(p.id));
                                      setActiveTab('movements');
                                    }}
                                    className="px-2 py-1 text-[11px] font-medium rounded bg-violet-600/10 text-violet-600 dark:text-violet-400 hover:bg-violet-600/20 cursor-pointer"
                                    title="Adjust Stock"
                                  >
                                    Adjust
                                  </button>
                                  <button
                                    onClick={() => openEditProductModal(p)}
                                    className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                                    title="Edit Product"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    onClick={() => handleToggleArchiveProduct(p)}
                                    className="p-1 text-slate-400 hover:text-amber-500 cursor-pointer"
                                    title={p.isArchived ? 'Restore Product' : 'Archive Product'}
                                  >
                                    <Archive className="w-3.5 h-3.5" />
                                  </button>
                                </>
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

            {totalPages > 1 && (
              <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500">
                <span>
                  Page {page} of {totalPages} ({filteredProducts.length} products)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
                  >
                    Prev
                  </button>
                  <button
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="px-2.5 py-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* =====================================================================
          TAB 2: STOCK ADJUSTMENTS & MOVEMENT LEDGER
      ===================================================================== */}
      {activeTab === 'movements' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {canEdit && (
            <form
              onSubmit={handleStockAdjustment}
              className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4 h-fit"
            >
              <div>
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  Record Stock Adjustment / Movement
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Every stock change requires an auditable reason and writes to inventory_transactions.
                </p>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  Product SKU *
                </label>
                <select
                  required
                  value={adjProductId}
                  onChange={(e) => setAdjProductId(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                >
                  <option value="">Select Product...</option>
                  {products
                    .filter((p: any) => !p.isArchived)
                    .map((p: any) => (
                      <option key={p.id} value={p.id}>
                        {p.sku} — {p.name} (On Hand: {p.stockQuantity}, Avail:{' '}
                        {p.stockQuantity - (p.reservedQuantity || 0)})
                      </option>
                    ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    Movement Type *
                  </label>
                  <select
                    value={adjType}
                    onChange={(e) => setAdjType(e.target.value as any)}
                    className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                  >
                    <option value="in">Stock-In (+)</option>
                    <option value="out">Stock-Out (-)</option>
                    <option value="adjustment">Signed Delta Adjustment</option>
                    <option value="reserve">Reserve Stock</option>
                    <option value="release_reserve">Release Reserved</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    Quantity {adjType === 'adjustment' ? '(+/- Delta)' : '*'}
                  </label>
                  <input
                    type="number"
                    required
                    value={adjQuantity}
                    onChange={(e) => setAdjQuantity(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    Unit Cost (Optional)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={adjUnitCost}
                    onChange={(e) => setAdjUnitCost(e.target.value)}
                    placeholder="Uses current cost"
                    className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 mb-1">
                    Warehouse (Optional)
                  </label>
                  <select
                    value={adjWarehouseId}
                    onChange={(e) => setAdjWarehouseId(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                  >
                    <option value="">Global / Primary</option>
                    {warehouses.map((w: any) => (
                      <option key={w.id} value={w.id}>
                        {w.code} — {w.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  Mandatory Audit Reason *
                </label>
                <input
                  type="text"
                  required
                  minLength={3}
                  value={adjReason}
                  onChange={(e) => setAdjReason(e.target.value)}
                  placeholder="e.g., Physical cycle count reconciliation / Damaged unit write-off"
                  className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 text-xs font-semibold rounded-lg bg-violet-600 hover:bg-violet-500 text-white disabled:opacity-50 cursor-pointer"
              >
                {submitting ? 'Recording...' : 'Commit Stock Movement'}
              </button>
            </form>
          )}

          <div className={canEdit ? 'lg:col-span-2 space-y-3' : 'lg:col-span-3 space-y-3'}>
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Immutable Stock Movement History (inventory_transactions)
              </h3>
              <select
                value={txTypeFilter}
                onChange={(e) => setTxTypeFilter(e.target.value)}
                className="px-3 py-1.5 text-xs rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
              >
                <option value="all">All Movement Types</option>
                <option value="in">Stock-In</option>
                <option value="out">Stock-Out</option>
                <option value="adjustment">Adjustment</option>
                <option value="transfer">Warehouse Transfer</option>
              </select>
            </div>

            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold uppercase tracking-wider text-slate-500 bg-slate-50/60 dark:bg-slate-900/50">
                      <th className="py-3 px-4">Timestamp</th>
                      <th className="py-3 px-4">Product</th>
                      <th className="py-3 px-4">Type</th>
                      <th className="py-3 px-4 text-right">Qty</th>
                      <th className="py-3 px-4 text-right">Unit Cost</th>
                      <th className="py-3 px-4">Reason / Reference</th>
                      <th className="py-3 px-4">Actor</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                    {inventoryTransactions
                      .filter((t: any) => txTypeFilter === 'all' || t.type === txTypeFilter)
                      .map((tx: any) => {
                        const prod = products.find((p: any) => p.id === tx.productId);
                        return (
                          <tr key={tx.id}>
                            <td className="py-2.5 px-4 font-mono text-[11px] text-slate-500">
                              {new Date(tx.createdAt).toLocaleString()}
                            </td>
                            <td className="py-2.5 px-4">
                              <div className="font-semibold text-slate-900 dark:text-white">
                                {prod?.name || `Product #${tx.productId}`}
                              </div>
                              <div className="text-[10px] font-mono text-slate-400">
                                {prod?.sku || ''}
                              </div>
                            </td>
                            <td className="py-2.5 px-4">
                              <span
                                className={`px-2 py-0.5 rounded font-mono text-[10px] font-semibold uppercase ${
                                  tx.type === 'in'
                                    ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                    : tx.type === 'out'
                                    ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                                    : 'bg-violet-500/10 text-violet-600 dark:text-violet-400'
                                }`}
                              >
                                {tx.type}
                              </span>
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono font-semibold">
                              {tx.quantity}
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono text-slate-500">
                              {formatCurrency(tx.unitCost || 0)}
                            </td>
                            <td className="py-2.5 px-4">
                              <div className="text-slate-800 dark:text-slate-200">
                                {tx.reason || tx.referenceNote || '—'}
                              </div>
                              {tx.referenceType && (
                                <div className="text-[10px] font-mono text-slate-400">
                                  {tx.referenceType} · {tx.referenceId}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-4 text-[11px] text-slate-500">
                              {tx.actorEmail || 'system'}
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          TAB 3: WAREHOUSES & INTER-WAREHOUSE TRANSFERS
      ===================================================================== */}
      {activeTab === 'warehouses' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="space-y-6">
            {canCreate && (
              <form
                onSubmit={handleCreateWarehouse}
                className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3"
              >
                <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  Add Warehouse Location
                </h3>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    required
                    value={whCode}
                    onChange={(e) => setWhCode(e.target.value)}
                    placeholder="Code (e.g. WH-MUM)"
                    className="px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                  />
                  <input
                    type="text"
                    required
                    value={whName}
                    onChange={(e) => setWhName(e.target.value)}
                    placeholder="Warehouse Name *"
                    className="px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                  />
                </div>
                <input
                  type="text"
                  required
                  value={whLocation}
                  onChange={(e) => setWhLocation(e.target.value)}
                  placeholder="City / Address Location *"
                  className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                />
                <input
                  type="text"
                  value={whManager}
                  onChange={(e) => setWhManager(e.target.value)}
                  placeholder="Warehouse Manager Name"
                  className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                />
                <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={whIsDefault}
                    onChange={(e) => setWhIsDefault(e.target.checked)}
                  />
                  <span>Set as primary receiving warehouse</span>
                </label>
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2 px-4 text-xs font-semibold rounded-lg bg-violet-600 hover:bg-violet-500 text-white cursor-pointer"
                >
                  + Create Warehouse
                </button>
              </form>
            )}

            {canEdit && warehouses.length >= 2 && (
              <form
                onSubmit={handleWarehouseTransfer}
                className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3"
              >
                <div className="flex items-center gap-2">
                  <ArrowLeftRight className="w-4 h-4 text-violet-500" />
                  <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                    Warehouse-to-Warehouse Transfer
                  </h3>
                </div>
                <select
                  required
                  value={transferProductId}
                  onChange={(e) => setTransferProductId(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                >
                  <option value="">Select Product SKU...</option>
                  {products
                    .filter((p: any) => !p.isArchived)
                    .map((p: any) => (
                      <option key={p.id} value={p.id}>
                        {p.sku} — {p.name}
                      </option>
                    ))}
                </select>
                <div className="grid grid-cols-2 gap-2">
                  <select
                    required
                    value={transferFromWh}
                    onChange={(e) => setTransferFromWh(e.target.value)}
                    className="px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                  >
                    <option value="">From Warehouse...</option>
                    {warehouses.map((w: any) => (
                      <option key={w.id} value={w.id}>
                        {w.code} ({w.name})
                      </option>
                    ))}
                  </select>
                  <select
                    required
                    value={transferToWh}
                    onChange={(e) => setTransferToWh(e.target.value)}
                    className="px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                  >
                    <option value="">To Warehouse...</option>
                    {warehouses.map((w: any) => (
                      <option key={w.id} value={w.id}>
                        {w.code} ({w.name})
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="number"
                    min={1}
                    required
                    value={transferQty}
                    onChange={(e) => setTransferQty(e.target.value)}
                    placeholder="Quantity *"
                    className="px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                  />
                  <input
                    type="text"
                    required
                    value={transferReason}
                    onChange={(e) => setTransferReason(e.target.value)}
                    placeholder="Transfer Reason *"
                    className="px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                  />
                </div>
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2 px-4 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                >
                  Execute Stock Transfer
                </button>
              </form>
            )}
          </div>

          <div className="lg:col-span-2 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {warehouses.map((w: any) => {
                const stocks = warehouseStock.filter((ws: any) => ws.warehouseId === w.id);
                const totalUnits = stocks.reduce((s: number, r: any) => s + Number(r.quantity || 0), 0);
                return (
                  <div
                    key={w.id}
                    className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-xs font-bold text-violet-600 dark:text-violet-400">
                        {w.code}
                      </span>
                      {w.isDefault && (
                        <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-500 font-semibold">
                          PRIMARY
                        </span>
                      )}
                    </div>
                    <div className="font-display text-sm font-bold text-slate-900 dark:text-white">
                      {w.name}
                    </div>
                    <div className="text-xs text-slate-500">{w.location}</div>
                    <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs">
                      <span className="text-slate-400">Manager: {w.managerName || '—'}</span>
                      <span className="font-mono font-semibold text-slate-900 dark:text-white">
                        {totalUnits} units across {stocks.length} SKUs
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 font-display text-xs font-bold uppercase tracking-wider text-slate-500">
                Per-Warehouse Stock Matrix (warehouse_stock)
              </div>
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500">
                    <th className="py-2.5 px-4">Warehouse</th>
                    <th className="py-2.5 px-4">Product SKU</th>
                    <th className="py-2.5 px-4 text-right">Quantity On Hand</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {warehouseStock.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="py-6 text-center text-slate-500">
                        No location-specific stock records yet. Receive a PO or adjust stock into a warehouse.
                      </td>
                    </tr>
                  ) : (
                    warehouseStock.map((ws: any) => {
                      const wh = warehouses.find((w: any) => w.id === ws.warehouseId);
                      const prod = products.find((p: any) => p.id === ws.productId);
                      return (
                        <tr key={ws.id}>
                          <td className="py-2.5 px-4 font-medium">
                            {wh ? `${wh.code} — ${wh.name}` : `WH #${ws.warehouseId}`}
                          </td>
                          <td className="py-2.5 px-4">
                            {prod ? `${prod.sku} — ${prod.name}` : `Product #${ws.productId}`}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono font-semibold">
                            {ws.quantity}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          TAB 4: SUPPLIERS & VENDOR PAYABLES
      ===================================================================== */}
      {activeTab === 'suppliers' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
              Supplier Directory & Accounts Payable Balances
            </h3>
            {canCreate && (
              <div className="flex items-center gap-2">
                <button
                  onClick={() => {
                    setSupPaySupplierId(suppliers[0]?.id ? String(suppliers[0].id) : '');
                    setSupPayPoId('');
                    setSupPayAmount('');
                    setSupPayRef(`SPAY-${Date.now().toString().slice(-5)}`);
                    setSupPayModalOpen(true);
                  }}
                  className="px-3 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                >
                  Record Supplier Payment
                </button>
                <button
                  onClick={() => {
                    setEditingSupplier(null);
                    setSupCode(`SUP-${Math.floor(1000 + Math.random() * 9000)}`);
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
                  className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-violet-600 hover:bg-violet-500 text-white cursor-pointer"
                >
                  + New Supplier
                </button>
              </div>
            )}
          </div>

          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold uppercase text-slate-500 bg-slate-50/60 dark:bg-slate-900/50">
                  <th className="py-3 px-4">Code</th>
                  <th className="py-3 px-4">Supplier / Company</th>
                  <th className="py-3 px-4">Contact & Tax ID</th>
                  <th className="py-3 px-4 text-right">Total Purchased</th>
                  <th className="py-3 px-4 text-right">Outstanding Payable</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {suppliers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      No suppliers registered yet. Add a supplier to issue Purchase Orders.
                    </td>
                  </tr>
                ) : (
                  suppliers.map((s: any) => (
                    <tr key={s.id}>
                      <td className="py-3 px-4 font-mono font-semibold text-violet-600 dark:text-violet-400">
                        {s.supplierCode}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900 dark:text-white">{s.name}</div>
                        <div className="text-[11px] text-slate-500">{s.company || s.address}</div>
                      </td>
                      <td className="py-3 px-4">
                        <div>{s.email || s.phone || '—'}</div>
                        {s.taxId && (
                          <div className="font-mono text-[10px] text-slate-400">
                            GST/Tax: {s.taxId}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono">
                        {formatCurrency(s.totalPurchased || 0)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-bold text-amber-600 dark:text-amber-400">
                        {formatCurrency(s.outstandingBalance || 0)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            onClick={() => handleViewSupplierProfile(s.id)}
                            className="px-2.5 py-1 rounded bg-slate-100 dark:bg-slate-800 text-[11px] font-medium hover:bg-violet-600 hover:text-white cursor-pointer"
                          >
                            360 Ledger
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {supplierProfile && (
            <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-violet-500/40 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="font-display text-base font-bold text-slate-900 dark:text-white">
                    {supplierProfile.supplier.name} ({supplierProfile.supplier.supplierCode}) — Vendor 360 History
                  </h4>
                  <p className="text-xs text-slate-500">
                    Total Purchased: {formatCurrency(supplierProfile.supplier.totalPurchased)} · Outstanding Payable:{' '}
                    {formatCurrency(supplierProfile.supplier.outstandingBalance)}
                  </p>
                </div>
                <button
                  onClick={() => setSupplierProfile(null)}
                  className="p-1 text-slate-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900">
                  <div className="font-semibold mb-2">
                    Purchase Orders ({supplierProfile.purchaseOrders?.length || 0})
                  </div>
                  {(supplierProfile.purchaseOrders || []).map((po: any) => (
                    <div key={po.id} className="flex justify-between py-1 border-b border-slate-200/50 dark:border-slate-800">
                      <span className="font-mono">{po.poNumber} ({po.status})</span>
                      <span className="font-mono">{formatCurrency(po.totalAmount)}</span>
                    </div>
                  ))}
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900">
                  <div className="font-semibold mb-2">
                    Goods Receipts / GRNs ({supplierProfile.goodsReceipts?.length || 0})
                  </div>
                  {(supplierProfile.goodsReceipts || []).map((g: any) => (
                    <div key={g.id} className="flex justify-between py-1 border-b border-slate-200/50 dark:border-slate-800">
                      <span className="font-mono">{g.grnNumber}</span>
                      <span className="text-slate-400">{new Date(g.receivedAt).toLocaleDateString()}</span>
                    </div>
                  ))}
                </div>
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900">
                  <div className="font-semibold mb-2">
                    Supplier Payments ({supplierProfile.supplierPayments?.length || 0})
                  </div>
                  {(supplierProfile.supplierPayments || []).map((sp: any) => (
                    <div key={sp.id} className="flex justify-between py-1 border-b border-slate-200/50 dark:border-slate-800">
                      <span className="font-mono">{sp.paymentNumber}</span>
                      <span className="font-mono text-emerald-500">{formatCurrency(sp.amount)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          TAB 5: PURCHASE ORDERS, GRN & PURCHASE RETURNS
      ===================================================================== */}
      {activeTab === 'purchase-orders' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                Purchase Orders (PO), Goods Receipt Notes (GRN) & Returns
              </h3>
              <p className="text-[11px] text-slate-500">
                Stock quantities increase strictly when Goods Receipts (GRN) are recorded. Partial deliveries track backorders automatically.
              </p>
            </div>
            {canCreate && (
              <button
                onClick={() => {
                  setPoSupplierId(suppliers[0]?.id ? String(suppliers[0].id) : '');
                  setPoWarehouseId(warehouses[0]?.id ? String(warehouses[0].id) : '');
                  setPoBuilderOpen(true);
                }}
                className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-violet-600 hover:bg-violet-500 text-white cursor-pointer"
              >
                + Create Purchase Order
              </button>
            )}
          </div>

          {poBuilderOpen && (
            <form
              onSubmit={handleCreatePurchaseOrder}
              className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-violet-500/40 space-y-4"
            >
              <div className="flex items-center justify-between">
                <h4 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  New Multi-Item Purchase Order
                </h4>
                <button
                  type="button"
                  onClick={() => setPoBuilderOpen(false)}
                  className="text-slate-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Supplier *</label>
                  <select
                    required
                    value={poSupplierId}
                    onChange={(e) => setPoSupplierId(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                  >
                    <option value="">Select Supplier...</option>
                    {suppliers.map((s: any) => (
                      <option key={s.id} value={s.id}>
                        {s.supplierCode} — {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Receiving Warehouse</label>
                  <select
                    value={poWarehouseId}
                    onChange={(e) => setPoWarehouseId(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                  >
                    <option value="">Default Warehouse</option>
                    {warehouses.map((w: any) => (
                      <option key={w.id} value={w.id}>
                        {w.code} — {w.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Expected Delivery Date</label>
                  <input
                    type="date"
                    value={poExpectedDate}
                    onChange={(e) => setPoExpectedDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Initial PO Status</label>
                  <select
                    value={poStatus}
                    onChange={(e) => setPoStatus(e.target.value as any)}
                    className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                  >
                    <option value="submitted">Submitted to Supplier</option>
                    <option value="draft">Draft</option>
                  </select>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold">Line Items</span>
                  <button
                    type="button"
                    onClick={() =>
                      setPoLines([
                        ...poLines,
                        {
                          productId: '',
                          sku: '',
                          productName: '',
                          orderedQuantity: 5,
                          unitCost: '100',
                          discountAmount: '0',
                          taxRate: '18',
                        },
                      ])
                    }
                    className="text-xs text-violet-500 font-semibold cursor-pointer"
                  >
                    + Add Line Item
                  </button>
                </div>

                {poLines.map((line, idx) => (
                  <div key={idx} className="grid grid-cols-1 md:grid-cols-6 gap-2 items-center">
                    <select
                      value={line.productId}
                      onChange={(e) => {
                        const pid = e.target.value;
                        const prod = products.find((p: any) => String(p.id) === pid);
                        const copy = [...poLines];
                        copy[idx] = {
                          ...copy[idx],
                          productId: pid,
                          sku: prod?.sku || copy[idx].sku,
                          productName: prod?.name || copy[idx].productName,
                          unitCost: String(prod?.purchasePrice || copy[idx].unitCost),
                          taxRate: String(prod?.taxRate || copy[idx].taxRate),
                        };
                        setPoLines(copy);
                      }}
                      className="px-2.5 py-1.5 text-xs rounded bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                    >
                      <option value="">Catalog SKU (Optional)</option>
                      {products
                        .filter((p: any) => !p.isArchived)
                        .map((p: any) => (
                          <option key={p.id} value={p.id}>
                            {p.sku} — {p.name}
                          </option>
                        ))}
                    </select>
                    <input
                      type="text"
                      required
                      value={line.productName}
                      onChange={(e) => {
                        const copy = [...poLines];
                        copy[idx].productName = e.target.value;
                        setPoLines(copy);
                      }}
                      placeholder="Item Name *"
                      className="px-2.5 py-1.5 text-xs rounded bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                    />
                    <input
                      type="number"
                      min={1}
                      required
                      value={line.orderedQuantity}
                      onChange={(e) => {
                        const copy = [...poLines];
                        copy[idx].orderedQuantity = Number(e.target.value);
                        setPoLines(copy);
                      }}
                      placeholder="Ordered Qty"
                      className="px-2.5 py-1.5 text-xs rounded bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                    />
                    <input
                      type="number"
                      step="0.01"
                      required
                      value={line.unitCost}
                      onChange={(e) => {
                        const copy = [...poLines];
                        copy[idx].unitCost = e.target.value;
                        setPoLines(copy);
                      }}
                      placeholder="Unit Cost"
                      className="px-2.5 py-1.5 text-xs rounded bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                    />
                    <input
                      type="number"
                      step="0.01"
                      value={line.taxRate}
                      onChange={(e) => {
                        const copy = [...poLines];
                        copy[idx].taxRate = e.target.value;
                        setPoLines(copy);
                      }}
                      placeholder="Tax %"
                      className="px-2.5 py-1.5 text-xs rounded bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                    />
                    {poLines.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setPoLines(poLines.filter((_, i) => i !== idx))}
                        className="text-rose-500 text-xs"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                ))}
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 text-xs font-semibold rounded-lg bg-violet-600 hover:bg-violet-500 text-white cursor-pointer"
                >
                  Issue Purchase Order
                </button>
              </div>
            </form>
          )}

          <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold uppercase text-slate-500 bg-slate-50/60 dark:bg-slate-900/50">
                  <th className="py-3 px-4">PO Number</th>
                  <th className="py-3 px-4">Supplier</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Receipt Progress (GRN)</th>
                  <th className="py-3 px-4 text-right">Total Amount</th>
                  <th className="py-3 px-4 text-right">Balance Due</th>
                  <th className="py-3 px-4 text-right">Workflow Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {purchaseOrders.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500">
                      No Purchase Orders created yet.
                    </td>
                  </tr>
                ) : (
                  purchaseOrders.map((po: any) => {
                    const items = purchaseOrderItems.filter((i: any) => i.purchaseOrderId === po.id);
                    const totalOrd = items.reduce((s: number, i: any) => s + Number(i.orderedQuantity || 0), 0);
                    const totalRec = items.reduce((s: number, i: any) => s + Number(i.receivedQuantity || 0), 0);
                    const totalRet = items.reduce((s: number, i: any) => s + Number(i.returnedQuantity || 0), 0);

                    return (
                      <tr key={po.id}>
                        <td className="py-3 px-4 font-mono font-semibold text-slate-900 dark:text-white">
                          {po.poNumber}
                        </td>
                        <td className="py-3 px-4">{po.supplierName}</td>
                        <td className="py-3 px-4">
                          <span
                            className={`px-2 py-0.5 rounded font-mono text-[10px] font-semibold uppercase ${
                              po.status === 'received'
                                ? 'bg-emerald-500/10 text-emerald-500'
                                : po.status === 'partially_received'
                                ? 'bg-amber-500/10 text-amber-500'
                                : po.status === 'cancelled'
                                ? 'bg-rose-500/10 text-rose-500'
                                : 'bg-violet-500/10 text-violet-500'
                            }`}
                          >
                            {po.status}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-mono text-[11px]">
                          {totalRec} / {totalOrd} received
                          {totalRet > 0 ? ` (${totalRet} returned)` : ''}
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-semibold">
                          {formatCurrency(po.totalAmount)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-amber-600 dark:text-amber-400">
                          {formatCurrency(po.balanceDue)}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {canEdit &&
                              po.status !== 'received' &&
                              po.status !== 'cancelled' && (
                                <button
                                  onClick={() => openGrnModal(po)}
                                  className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold cursor-pointer"
                                >
                                  Receive Goods (GRN)
                                </button>
                              )}
                            {canEdit && totalRec > totalRet && (
                              <button
                                onClick={() => openPurchaseReturnModal(po)}
                                className="px-2 py-1 rounded bg-amber-500/10 text-amber-600 dark:text-amber-400 text-[11px] font-medium cursor-pointer"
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

          {/* GRN Modal */}
          {grnPo && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
              <form
                onSubmit={handleReceiveGrn}
                className="max-w-xl w-full rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4"
              >
                <div className="flex items-center justify-between">
                  <h4 className="font-display text-base font-bold text-slate-900 dark:text-white">
                    Record Goods Receipt Note (GRN) — {grnPo.poNumber}
                  </h4>
                  <button type="button" onClick={() => setGrnPo(null)}>
                    <X className="w-4 h-4 text-slate-400" />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">
                      Supplier Delivery Note / Challan
                    </label>
                    <input
                      type="text"
                      value={grnDeliveryNote}
                      onChange={(e) => setGrnDeliveryNote(e.target.value)}
                      placeholder="e.g. DN-88412"
                      className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">
                      Destination Warehouse
                    </label>
                    <select
                      value={grnWarehouseId}
                      onChange={(e) => setGrnWarehouseId(e.target.value)}
                      className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                    >
                      <option value="">Global Inventory</option>
                      {warehouses.map((w: any) => (
                        <option key={w.id} value={w.id}>
                          {w.code} — {w.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="text-xs font-semibold">
                    Enter Actual Quantities Received Now (Partial deliveries keep remaining on backorder):
                  </div>
                  {purchaseOrderItems
                    .filter((i: any) => i.purchaseOrderId === grnPo.id)
                    .map((item: any) => {
                      const rem = Math.max(0, item.orderedQuantity - item.receivedQuantity);
                      return (
                        <div
                          key={item.id}
                          className="flex items-center justify-between p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900 text-xs"
                        >
                          <div>
                            <div className="font-semibold">{item.productName}</div>
                            <div className="text-[11px] text-slate-500">
                              Ordered: {item.orderedQuantity} · Already Received: {item.receivedQuantity} · Remaining: {rem}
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
                            className="w-24 px-2.5 py-1.5 text-xs font-mono rounded bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700"
                          />
                        </div>
                      );
                    })}
                </div>

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setGrnPo(null)}
                    className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                  >
                    Confirm GRN & Update Stock
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* Purchase Return Modal */}
          {returnPo && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
              <form
                onSubmit={handleCreatePurchaseReturn}
                className="max-w-xl w-full rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4"
              >
                <div className="flex items-center justify-between">
                  <h4 className="font-display text-base font-bold text-slate-900 dark:text-white">
                    Record Purchase Return — {returnPo.poNumber}
                  </h4>
                  <button type="button" onClick={() => setReturnPo(null)}>
                    <X className="w-4 h-4 text-slate-400" />
                  </button>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">
                    Mandatory Return Reason *
                  </label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    value={returnReason}
                    onChange={(e) => setReturnReason(e.target.value)}
                    placeholder="e.g. Defective batch / Transit damage"
                    className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                  />
                </div>

                <div className="space-y-2">
                  {purchaseOrderItems
                    .filter((i: any) => i.purchaseOrderId === returnPo.id)
                    .map((item: any) => {
                      const maxRet = Math.max(0, item.receivedQuantity - item.returnedQuantity);
                      return (
                        <div
                          key={item.id}
                          className="flex items-center justify-between p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900 text-xs"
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
                            className="w-24 px-2.5 py-1.5 text-xs font-mono rounded bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700"
                          />
                        </div>
                      );
                    })}
                </div>

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setReturnPo(null)}
                    className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-4 py-2 text-xs font-semibold rounded-lg bg-amber-600 hover:bg-amber-500 text-white cursor-pointer"
                  >
                    Confirm Purchase Return
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      )}

      {/* Create / Edit Product Modal */}
      {productModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <form
            onSubmit={handleSaveProduct}
            className="max-w-lg w-full rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                {editingProduct ? `Edit Product — ${editingProduct.sku}` : 'Create New Product SKU'}
              </h3>
              <button type="button" onClick={() => setProductModalOpen(false)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">SKU *</label>
                <input
                  type="text"
                  required
                  value={prodSku}
                  onChange={(e) => setProdSku(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Barcode / EAN</label>
                <input
                  type="text"
                  value={prodBarcode}
                  onChange={(e) => setProdBarcode(e.target.value)}
                  placeholder="Optional barcode"
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Product Name *</label>
                <input
                  type="text"
                  required
                  value={prodName}
                  onChange={(e) => setProdName(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Category *</label>
                <input
                  type="text"
                  required
                  value={prodCategory}
                  onChange={(e) => setProdCategory(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Purchase Cost</label>
                <input
                  type="number"
                  step="0.01"
                  value={prodPurchasePrice}
                  onChange={(e) => setProdPurchasePrice(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Selling Price *</label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={prodUnitPrice}
                  onChange={(e) => setProdUnitPrice(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Tax Rate %</label>
                <input
                  type="number"
                  step="0.01"
                  value={prodTaxRate}
                  onChange={(e) => setProdTaxRate(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              {!editingProduct && (
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Opening Stock</label>
                  <input
                    type="number"
                    value={prodStockQuantity}
                    onChange={(e) => setProdStockQuantity(e.target.value)}
                    className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                  />
                </div>
              )}
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Reserved Qty</label>
                <input
                  type="number"
                  min={0}
                  value={prodReservedQuantity}
                  onChange={(e) => setProdReservedQuantity(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Reorder Alert Level</label>
                <input
                  type="number"
                  min={0}
                  value={prodReorderLevel}
                  onChange={(e) => setProdReorderLevel(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setProductModalOpen(false)}
                className="px-3.5 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-violet-600 hover:bg-violet-500 text-white cursor-pointer"
              >
                {editingProduct ? 'Save Changes' : 'Create Product SKU'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* CSV Import Modal */}
      {csvModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <form
            onSubmit={handleImportProductsCsv}
            className="max-w-lg w-full rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Batch Import Products CSV
              </h3>
              <button type="button" onClick={() => setCsvModalOpen(false)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            <textarea
              rows={6}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              className="w-full p-3 text-xs font-mono rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCsvModalOpen(false)}
                className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-violet-600 hover:bg-violet-500 text-white cursor-pointer"
              >
                Validate & Import CSV
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Supplier Modal */}
      {supplierModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <form
            onSubmit={handleSaveSupplier}
            className="max-w-lg w-full rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                New Supplier Profile
              </h3>
              <button type="button" onClick={() => setSupplierModalOpen(false)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <input
                type="text"
                required
                value={supCode}
                onChange={(e) => setSupCode(e.target.value)}
                placeholder="Supplier Code *"
                className="px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
              />
              <input
                type="text"
                required
                value={supName}
                onChange={(e) => setSupName(e.target.value)}
                placeholder="Supplier Name *"
                className="px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <input
                type="email"
                value={supEmail}
                onChange={(e) => setSupEmail(e.target.value)}
                placeholder="Email"
                className="px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
              />
              <input
                type="text"
                value={supTaxId}
                onChange={(e) => setSupTaxId(e.target.value)}
                placeholder="GST / Tax ID"
                className="px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
              />
            </div>
            <input
              type="text"
              value={supAddress}
              onChange={(e) => setSupAddress(e.target.value)}
              placeholder="Address"
              className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSupplierModalOpen(false)}
                className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-violet-600 hover:bg-violet-500 text-white cursor-pointer"
              >
                Save Supplier
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Supplier Payment Modal */}
      {supPayModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <form
            onSubmit={handleRecordSupplierPayment}
            className="max-w-md w-full rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Record Supplier Payment
              </h3>
              <button type="button" onClick={() => setSupPayModalOpen(false)}>
                <X className="w-4 h-4 text-slate-400" />
              </button>
            </div>
            <select
              required
              value={supPaySupplierId}
              onChange={(e) => setSupPaySupplierId(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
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
              className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
            />
            <input
              type="text"
              required
              value={supPayRef}
              onChange={(e) => setSupPayRef(e.target.value)}
              placeholder="Unique Reference / UTR Number *"
              className="w-full px-3 py-2 text-xs rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSupPayModalOpen(false)}
                className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
              >
                Record Disbursal
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
