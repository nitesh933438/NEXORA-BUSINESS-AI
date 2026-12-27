import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  computeInventoryOverviewStats,
  evaluateStockAdjustmentConfirmation,
  getConfiguredReorderThreshold,
  getLowStockAlertItems,
  getProductStockStatus,
  InventoryTransactionRecord,
  ProductRecord,
  resolveInventoryPermissions,
  WarehouseRecord,
  WarehouseStockRecord,
} from '../src/lib/inventoryModule.ts';
import { WorkspaceContext, WorkspaceContextValue } from '../src/context/WorkspaceContext.tsx';
import { InventoryPurchaseModuleView } from '../src/components/modules/InventoryPurchaseModuleView.tsx';

const sampleProducts: ProductRecord[] = [
  {
    id: 1,
    organizationId: 1,
    sku: 'SKU-ZERO-TH',
    name: 'Zero Threshold Keyboard',
    category: 'Hardware',
    purchasePrice: '25.00',
    unitPrice: '50.00',
    taxRate: '18.00',
    stockQuantity: 4,
    reservedQuantity: 0,
    reorderLevel: 0,
    isArchived: false,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 2,
    organizationId: 1,
    sku: 'SKU-LOW-1',
    name: 'USB-C Dock',
    category: 'Accessories',
    purchasePrice: '40.00',
    unitPrice: '90.00',
    taxRate: '18.00',
    stockQuantity: 8,
    reservedQuantity: 3,
    reorderLevel: 10,
    isArchived: false,
    createdAt: '2026-01-02T00:00:00Z',
    updatedAt: '2026-01-02T00:00:00Z',
  },
  {
    id: 3,
    organizationId: 1,
    sku: 'SKU-OUT-1',
    name: '27-inch Display',
    category: 'Monitors',
    purchasePrice: '150.00',
    unitPrice: '300.00',
    taxRate: '18.00',
    stockQuantity: 2,
    reservedQuantity: 2,
    reorderLevel: 5,
    isArchived: false,
    createdAt: '2026-01-03T00:00:00Z',
    updatedAt: '2026-01-03T00:00:00Z',
  },
  {
    id: 4,
    organizationId: 1,
    sku: 'SKU-ARCH-1',
    name: 'Legacy VGA Adapter',
    category: 'Cables',
    purchasePrice: '5.00',
    unitPrice: '15.00',
    taxRate: '12.00',
    stockQuantity: 0,
    reservedQuantity: 0,
    reorderLevel: 5,
    isArchived: true,
    createdAt: '2026-01-04T00:00:00Z',
    updatedAt: '2026-01-04T00:00:00Z',
  },
];

const sampleWarehouses: WarehouseRecord[] = [
  {
    id: 101,
    organizationId: 1,
    code: 'WH-MAIN',
    name: 'Main Fulfillment Hub',
    location: 'Austin, TX',
    isDefault: true,
    status: 'active',
    createdAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 102,
    organizationId: 1,
    code: 'WH-EAST',
    name: 'East Coast Annex',
    location: 'Newark, NJ',
    isDefault: false,
    status: 'inactive',
    createdAt: '2026-01-02T00:00:00Z',
  },
];

const sampleWarehouseStock: WarehouseStockRecord[] = [
  {
    id: 201,
    organizationId: 1,
    warehouseId: 101,
    productId: 2,
    quantity: 8,
    reservedQuantity: 3,
    updatedAt: '2026-01-10T00:00:00Z',
  },
  {
    id: 202,
    organizationId: 1,
    warehouseId: 101,
    productId: 3,
    quantity: 2,
    reservedQuantity: 2,
    updatedAt: '2026-01-10T00:00:00Z',
  },
];

const nowMs = Date.parse('2026-11-28T12:00:00Z');
const sampleTransactions: InventoryTransactionRecord[] = [
  {
    id: 301,
    organizationId: 1,
    productId: 2,
    warehouseId: 101,
    type: 'out',
    quantity: 3,
    unitCost: '40.00',
    reason: 'Sales order reserve',
    referenceType: 'sales_order',
    referenceId: '45',
    createdAt: '2026-11-26T10:00:00Z',
  },
  {
    id: 302,
    organizationId: 1,
    productId: 1,
    warehouseId: 101,
    type: 'in',
    quantity: 4,
    unitCost: '25.00',
    reason: 'Initial receiving',
    createdAt: '2026-10-01T10:00:00Z',
  },
];

describe('Phase 3B-8: Products & Inventory Calculations and Safety Checks', () => {
  it('respects reorderLevel = 0 instead of coercing to 10 and avoids fabricating missing thresholds', () => {
    assert.strictEqual(getConfiguredReorderThreshold(sampleProducts[0]), 0);
    assert.strictEqual(getProductStockStatus(sampleProducts[0]), 'healthy');

    const noThresholdProduct = { ...sampleProducts[0], reorderLevel: undefined as unknown as number };
    assert.strictEqual(getConfiguredReorderThreshold(noThresholdProduct), null);
    assert.strictEqual(getProductStockStatus(noThresholdProduct), 'healthy');

    assert.strictEqual(getProductStockStatus(sampleProducts[1]), 'low_stock');
    assert.strictEqual(getProductStockStatus(sampleProducts[2]), 'out_of_stock');
    assert.strictEqual(getProductStockStatus(sampleProducts[3]), 'archived');
  });

  it('computes 8-card overview KPIs accurately from real product, warehouse, and ledger data', () => {
    const stats = computeInventoryOverviewStats(
      sampleProducts,
      sampleWarehouses,
      sampleWarehouseStock,
      sampleTransactions,
      nowMs,
      false
    );

    assert.strictEqual(stats.totalProducts, 4);
    assert.strictEqual(stats.activeProducts, 3);
    assert.strictEqual(stats.archivedCount, 1);
    assert.strictEqual(stats.healthyCount, 1);
    assert.strictEqual(stats.lowStockCount, 1);
    assert.strictEqual(stats.outOfStockCount, 1);
    assert.strictEqual(stats.totalUnitsOnHand, 14);
    assert.strictEqual(stats.totalUnitsReserved, 5);
    assert.strictEqual(stats.totalUnitsAvailable, 9);
    // Valuation: 4*25 (100) + 8*40 (320) + 2*150 (300) = 720
    assert.strictEqual(stats.totalCostValuation, 720);
    // Retail: 4*50 (200) + 8*90 (720) + 2*300 (600) = 1520
    assert.strictEqual(stats.totalRetailValuation, 1520);
    assert.strictEqual(stats.totalWarehouses, 2);
    assert.strictEqual(stats.activeWarehouses, 1);
    assert.strictEqual(stats.recentMovements7d, 1);
    assert.strictEqual(stats.totalMovements, 2);
  });

  it('builds low stock alert list sorted by out_of_stock first with shortfalls and warehouse context', () => {
    const alerts = getLowStockAlertItems(sampleProducts, sampleWarehouses, sampleWarehouseStock);
    assert.strictEqual(alerts.length, 2);
    assert.strictEqual(alerts[0].product.id, 3);
    assert.strictEqual(alerts[0].status, 'out_of_stock');
    assert.strictEqual(alerts[0].availableStock, 0);
    assert.strictEqual(alerts[0].shortfall, 5);
    assert.strictEqual(alerts[0].warehouseBreakdowns[0].warehouseCode, 'WH-MAIN');

    assert.strictEqual(alerts[1].product.id, 2);
    assert.strictEqual(alerts[1].status, 'low_stock');
    assert.strictEqual(alerts[1].availableStock, 5);
    assert.strictEqual(alerts[1].shortfall, 5);
  });

  it('requires explicit confirmation for stock deductions, count overrides, large movements, or zeroing availability', () => {
    const routineIn = evaluateStockAdjustmentConfirmation({
      type: 'in',
      currentStock: 10,
      projectedStock: 15,
      projectedAvailable: 15,
      quantityDelta: 5,
    });
    assert.strictEqual(routineIn.requiresConfirmation, false);

    const stockOut = evaluateStockAdjustmentConfirmation({
      type: 'out',
      currentStock: 10,
      projectedStock: 5,
      projectedAvailable: 5,
      quantityDelta: -5,
    });
    assert.strictEqual(stockOut.requiresConfirmation, true);

    const countOverride = evaluateStockAdjustmentConfirmation({
      type: 'adjustment',
      currentStock: 10,
      projectedStock: 12,
      projectedAvailable: 12,
      quantityDelta: 2,
    });
    assert.strictEqual(countOverride.requiresConfirmation, true);

    const highVolIn = evaluateStockAdjustmentConfirmation({
      type: 'in',
      currentStock: 10,
      projectedStock: 60,
      projectedAvailable: 60,
      quantityDelta: 50,
    });
    assert.strictEqual(highVolIn.requiresConfirmation, true);
  });

  it('supports super admin permission override while staying fail-closed for unauthorized roles', () => {
    const superPerms = resolveInventoryPermissions({ permissions: [] }, 'employee', {
      isSuperAdmin: true,
    });
    assert.deepStrictEqual(superPerms, {
      canView: true,
      canCreate: true,
      canEdit: true,
      canDelete: true,
    });

    const deniedPerms = resolveInventoryPermissions({ permissions: [] }, 'employee', {
      isSuperAdmin: false,
    });
    assert.deepStrictEqual(deniedPerms, {
      canView: false,
      canCreate: false,
      canEdit: false,
      canDelete: false,
    });
  });
});

describe('Phase 3B-8: InventoryPurchaseModuleView SSR & UI Guardrails', () => {
  const buildContext = (overrides: Partial<WorkspaceContextValue> = {}): WorkspaceContextValue =>
    ({
      userProfile: { id: 1, uid: 'u1', email: 'owner@test.io', fullName: 'Owner', isSuperAdmin: false },
      activeOrg: { id: 1, name: 'Acme Ops', slug: 'acme-ops', currency: 'USD', allowNegativeStock: false },
      workspaces: [],
      effectiveRole: 'owner',
      actualRole: 'owner',
      bundle: {
        organization: { id: 1, name: 'Acme Ops', currency: 'USD' },
        products: sampleProducts,
        warehouses: sampleWarehouses,
        warehouseStock: sampleWarehouseStock,
        inventoryTransactions: sampleTransactions,
        suppliers: [],
        purchaseOrders: [],
        purchaseOrderItems: [],
        goodsReceipts: [],
        purchaseReturns: [],
        supplierPayments: [],
        permissions: [],
      },
      loading: false,
      error: null,
      refreshWorkspace: async () => {},
      signInWithGoogle: async () => {},
      signInWithEmail: async () => {},
      registerWithEmail: async () => {},
      sendPasswordReset: async () => {},
      enterWorkspaceSandbox: async () => {},
      logoutWorkspace: async () => {},
      setActiveModule: () => {},
      switchOrganization: () => {},
      apiRequest: async () => ({}),
      updateOrgSettings: async () => {},
      formatCurrency: (val: any) => `$${Number(val || 0).toFixed(2)}`,
      ...overrides,
    }) as unknown as WorkspaceContextValue;

  it('renders all 8 real-data KPI cards, tabs, and warehouse breakdown in catalog view', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        WorkspaceContext.Provider,
        { value: buildContext() },
        React.createElement(InventoryPurchaseModuleView)
      )
    );

    for (const label of [
      'Total Products',
      'Active Products',
      'Low Stock',
      'Out of Stock',
      'Total Stock Units',
      'Inventory Valuation',
      'Total Warehouses',
      'Recent Movements (7d)',
      'Low Stock &amp; Alerts (2)',
      'Zero Threshold Keyboard',
      'Tax',
      'Warehouses',
    ]) {
      assert.ok(html.includes(label), `Expected rendered HTML to include "${label}"`);
    }
  });

  it('renders fail-closed restricted state when role lacks view permission', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        WorkspaceContext.Provider,
        {
          value: buildContext({
            effectiveRole: 'employee',
            actualRole: 'employee',
            bundle: {
              ...buildContext().bundle!,
              permissions: [
                {
                  role: 'employee',
                  moduleKey: 'products-inventory',
                  canView: false,
                  canCreate: false,
                  canEdit: false,
                  canDelete: false,
                },
              ],
            },
          }),
        },
        React.createElement(InventoryPurchaseModuleView)
      )
    );

    assert.ok(html.includes('Products &amp; Inventory Access Restricted'));
    assert.strictEqual(html.includes('Zero Threshold Keyboard'), false);
  });

  it('renders loading skeleton and error state cleanly when bundle is not yet loaded', () => {
    const loadingHtml = renderToStaticMarkup(
      React.createElement(
        WorkspaceContext.Provider,
        { value: buildContext({ loading: true, bundle: null }) },
        React.createElement(InventoryPurchaseModuleView)
      )
    );
    assert.ok(loadingHtml.includes('Loading content'));

    const errorHtml = renderToStaticMarkup(
      React.createElement(
        WorkspaceContext.Provider,
        { value: buildContext({ loading: false, error: 'Network timeout', bundle: null }) },
        React.createElement(InventoryPurchaseModuleView)
      )
    );
    assert.ok(errorHtml.includes('Unable to load inventory workspace'));
    assert.ok(errorHtml.includes('Network timeout'));
  });

  it('enforces design guardrails with zero banned classes, Sparkles, or browser popups', () => {
    const filesToCheck = [
      'src/components/modules/InventoryPurchaseModuleView.tsx',
      'src/components/modules/inventory/ProductsCatalogTab.tsx',
      'src/components/modules/inventory/StockMovementsTab.tsx',
      'src/components/modules/inventory/WarehousesTab.tsx',
      'src/components/modules/inventory/Product360Drawer.tsx',
      'src/components/modules/inventory/WarehouseInventoryDrawer.tsx',
      'src/components/modules/inventory/StockAdjustmentModal.tsx',
      'src/components/modules/inventory/ProductFormModal.tsx',
    ];

    for (const rel of filesToCheck) {
      const content = fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
      assert.strictEqual(content.includes('border-l-4'), false, `${rel} contains banned border-l-4`);
      assert.strictEqual(content.includes('Sparkles'), false, `${rel} contains banned Sparkles`);
      assert.strictEqual(content.includes('window.alert'), false, `${rel} contains window.alert`);
      assert.strictEqual(content.includes('window.open'), false, `${rel} contains window.open`);
    }
  });
});
