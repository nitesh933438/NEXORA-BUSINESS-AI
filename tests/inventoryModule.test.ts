import 'dotenv/config';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { and, eq, inArray } from 'drizzle-orm';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createApp } from '../server.ts';
import { setTokenVerifierForTesting } from '../src/middleware/auth.ts';
import { db } from '../src/db/index.ts';
import {
  auditLogs,
  customers,
  goodsReceipts,
  inventoryTransactions,
  orderItems,
  orders,
  organizations,
  organizationMemberships,
  products,
  purchaseOrderItems,
  purchaseOrders,
  purchaseReturns,
  rolesPermissions,
  storageFiles,
  suppliers,
  users,
  warehouses,
  warehouseStock,
} from '../src/db/schema.ts';
import {
  buildInventoryTransactionsCsvContent,
  buildProduct360Profile,
  buildProductsCsvContent,
  buildWarehouseSummary,
  computeInventoryKpiSummary,
  evaluateWarehouseOrderFulfillment,
  filterAndSortProducts,
  filterAndSortTransactions,
  getProductAvailableStock,
  getProductsCsvData,
  getProductStockStatus,
  InventoryTransactionRecord,
  MAX_CSV_BYTES,
  parseProductsCsvText,
  ProductRecord,
  resolveInventoryPermissions,
  validateProductClientPayload,
  validateStockAdjustmentClientPayload,
  validateStockTransferClientPayload,
  WarehouseRecord,
  WarehouseStockRecord,
} from '../src/lib/inventoryModule.ts';
import { filterBundleByRolePermissions } from '../src/lib/crmModule.ts';
import { sanitizeCsvCell } from '../src/lib/csv.ts';
import { validatePositiveAmount } from '../src/lib/validation.ts';
import { setStorageAdapterForTesting } from '../src/services/storage.ts';
import { getLowStockProducts } from '../src/db/aiTools.ts';
import {
  adjustProductStockWorkflow,
  createPurchaseOrderWorkflow,
  receivePurchaseOrderGoodsWorkflow,
  upsertProductWorkflow,
  upsertSupplierWorkflow,
  upsertWarehouseWorkflow,
} from '../src/db/phase3Workflows.ts';
import { upsertCustomerWorkflow } from '../src/db/workflows.ts';
import { WorkspaceContext, WorkspaceContextValue } from '../src/context/WorkspaceContext.tsx';
import { InventoryPurchaseModuleView } from '../src/components/modules/InventoryPurchaseModuleView.tsx';
import { SalesOrdersModuleView } from '../src/components/modules/SalesOrdersModuleView.tsx';
import { WarehouseFormModal } from '../src/components/modules/inventory/WarehouseFormModal.tsx';

describe('Phase UI-5B: Pure Inventory Module Logic & Calculations', () => {
  const mockProducts: ProductRecord[] = [
    {
      id: 1,
      organizationId: 10,
      sku: 'SKU-HEALTHY',
      name: 'Wireless Mechanical Keyboard',
      category: 'Electronics',
      purchasePrice: '45.00',
      unitPrice: '99.00',
      taxRate: '10.00',
      stockQuantity: 100,
      reservedQuantity: 20,
      reorderLevel: 25,
      isArchived: false,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    },
    {
      id: 2,
      organizationId: 10,
      sku: 'SKU-LOW',
      name: 'Ergonomic Mouse Pad',
      category: 'Accessories',
      purchasePrice: '8.00',
      unitPrice: '20.00',
      taxRate: '10.00',
      stockQuantity: 15,
      reservedQuantity: 5,
      reorderLevel: 15,
      isArchived: false,
      createdAt: '2026-01-02T00:00:00Z',
      updatedAt: '2026-01-02T00:00:00Z',
    },
    {
      id: 3,
      organizationId: 10,
      sku: 'SKU-OUT',
      name: 'USB-C Fast Charger 65W',
      category: 'Electronics',
      purchasePrice: '15.00',
      unitPrice: '35.00',
      taxRate: '10.00',
      stockQuantity: 10,
      reservedQuantity: 10,
      reorderLevel: 20,
      isArchived: false,
      createdAt: '2026-01-03T00:00:00Z',
      updatedAt: '2026-01-03T00:00:00Z',
    },
    {
      id: 4,
      organizationId: 10,
      sku: 'SKU-ARCHIVED',
      name: 'Legacy VGA Cable',
      category: 'Cables',
      purchasePrice: '2.00',
      unitPrice: '5.00',
      taxRate: '0.00',
      stockQuantity: 50,
      reservedQuantity: 0,
      reorderLevel: 5,
      isArchived: true,
      createdAt: '2025-01-01T00:00:00Z',
      updatedAt: '2025-01-01T00:00:00Z',
    },
  ];

  const mockWarehouses: WarehouseRecord[] = [
    {
      id: 101,
      organizationId: 10,
      code: 'WH-MAIN',
      name: 'Central Hub',
      location: 'Austin, TX',
      managerName: 'Alex Mercer',
      isDefault: true,
      status: 'active',
      createdAt: '2026-01-01T00:00:00Z',
    },
    {
      id: 102,
      organizationId: 10,
      code: 'WH-EAST',
      name: 'East Coast Depot',
      location: 'Newark, NJ',
      managerName: 'Priya Nair',
      isDefault: false,
      status: 'active',
      createdAt: '2026-01-01T00:00:00Z',
    },
  ];

  const mockWarehouseStock: WarehouseStockRecord[] = [
    {
      id: 1001,
      organizationId: 10,
      warehouseId: 101,
      productId: 1,
      quantity: 70,
      reservedQuantity: 15,
      updatedAt: '2026-01-05T00:00:00Z',
    },
    {
      id: 1002,
      organizationId: 10,
      warehouseId: 102,
      productId: 1,
      quantity: 25,
      reservedQuantity: 5,
      updatedAt: '2026-01-05T00:00:00Z',
    },
    {
      id: 1003,
      organizationId: 10,
      warehouseId: 101,
      productId: 2,
      quantity: 15,
      reservedQuantity: 5,
      updatedAt: '2026-01-05T00:00:00Z',
    },
  ];

  const mockTransactions: InventoryTransactionRecord[] = [
    {
      id: 501,
      organizationId: 10,
      productId: 1,
      warehouseId: 101,
      type: 'in',
      quantity: 100,
      unitCost: '45.00',
      reason: 'Opening PO receipt',
      referenceType: 'purchase_order',
      referenceId: 'PO-1',
      actorEmail: 'ops@nexora.test',
      createdAt: '2026-01-10T10:00:00Z',
    },
    {
      id: 502,
      organizationId: 10,
      productId: 1,
      warehouseId: 101,
      toWarehouseId: 102,
      type: 'transfer',
      quantity: 25,
      unitCost: '45.00',
      reason: 'East coast replenishment',
      referenceType: 'warehouse_transfer',
      referenceId: '101->102',
      actorEmail: 'ops@nexora.test',
      createdAt: '2026-01-12T10:00:00Z',
    },
  ];

  it('computes available stock strictly as stockQuantity - reservedQuantity', () => {
    assert.strictEqual(getProductAvailableStock(mockProducts[0]), 80); // 100 - 20
    assert.strictEqual(getProductAvailableStock(mockProducts[1]), 10); // 15 - 5
    assert.strictEqual(getProductAvailableStock(mockProducts[2]), 0); // 10 - 10
    assert.strictEqual(
      getProductAvailableStock({ stockQuantity: 5, reservedQuantity: 12 }),
      -7
    );
  });

  it('evaluates stock status correctly (healthy, low_stock, out_of_stock, archived)', () => {
    assert.strictEqual(getProductStockStatus(mockProducts[0]), 'healthy');
    assert.strictEqual(getProductStockStatus(mockProducts[1]), 'low_stock');
    assert.strictEqual(getProductStockStatus(mockProducts[2]), 'out_of_stock');
    assert.strictEqual(getProductStockStatus(mockProducts[3]), 'archived');
  });

  it('computes inventory KPI summary accurately across catalog using canonical accounting math', () => {
    const kpi = computeInventoryKpiSummary(mockProducts, mockWarehouseStock);
    assert.strictEqual(kpi.totalSkus, 3);
    assert.strictEqual(kpi.archivedCount, 1);
    assert.strictEqual(kpi.totalUnitsOnHand, 125); // 100 + 15 + 10 (excludes archived)
    assert.strictEqual(kpi.totalUnitsReserved, 35); // 20 + 5 + 10
    assert.strictEqual(kpi.totalUnitsAvailable, 90); // 80 + 10 + 0

    // Cost valuation: 100*45 + 15*8 + 10*15 = 4500 + 120 + 150 = 4770.00
    assert.strictEqual(kpi.totalCostValuation, 4770);
    // Retail valuation: 100*99 + 15*20 + 10*35 = 9900 + 300 + 350 = 10550.00
    assert.strictEqual(kpi.totalRetailValuation, 10550);
    assert.strictEqual(kpi.outOfStockCount, 1);
    assert.strictEqual(kpi.lowStockCount, 1);
    assert.strictEqual(kpi.healthyCount, 1);
  });

  it('filters and sorts products by category, status, searchQuery, and warehouse', () => {
    const searchRes = filterAndSortProducts(mockProducts, mockWarehouseStock, {
      searchQuery: 'keyboard',
    });
    assert.strictEqual(searchRes.totalCount, 1);
    assert.strictEqual(searchRes.filtered[0].sku, 'SKU-HEALTHY');

    const catRes = filterAndSortProducts(mockProducts, mockWarehouseStock, {
      category: 'Electronics',
    });
    assert.strictEqual(catRes.totalCount, 2);

    const lowStockRes = filterAndSortProducts(mockProducts, mockWarehouseStock, {
      stockStatus: 'low_stock',
    });
    assert.strictEqual(lowStockRes.totalCount, 1);
    assert.strictEqual(lowStockRes.filtered[0].sku, 'SKU-LOW');

    const archivedRes = filterAndSortProducts(mockProducts, mockWarehouseStock, {
      stockStatus: 'archived',
    });
    assert.strictEqual(archivedRes.totalCount, 1);
    assert.strictEqual(archivedRes.filtered[0].sku, 'SKU-ARCHIVED');

    const warehouseRes = filterAndSortProducts(mockProducts, mockWarehouseStock, {
      warehouseId: 102,
    });
    assert.strictEqual(warehouseRes.totalCount, 1);
    assert.strictEqual(warehouseRes.filtered[0].sku, 'SKU-HEALTHY');

    const sortDescRes = filterAndSortProducts(mockProducts, mockWarehouseStock, {
      sortBy: 'price',
      sortOrder: 'desc',
    });
    assert.strictEqual(sortDescRes.filtered[0].sku, 'SKU-HEALTHY');
  });

  it('builds Product 360 profile and Warehouse summary accurately', () => {
    const profile = buildProduct360Profile(
      1,
      mockProducts,
      mockWarehouses,
      mockWarehouseStock,
      mockTransactions
    );
    assert.ok(profile);
    assert.strictEqual(profile.availableStock, 80);
    assert.strictEqual(profile.costValuation, 4500);
    assert.strictEqual(profile.retailValuation, 9900);
    assert.strictEqual(profile.warehouseAllocations.length, 2);
    assert.strictEqual(profile.unallocatedStock, 5); // 100 on hand - (70 + 25) allocated
    assert.strictEqual(profile.recentTransactions.length, 2);

    const whSummary = buildWarehouseSummary(101, mockWarehouses, mockProducts, mockWarehouseStock);
    assert.ok(whSummary);
    assert.strictEqual(whSummary.totalSkusStocked, 2);
    assert.strictEqual(whSummary.totalUnitsOnHand, 85); // 70 + 15
    assert.strictEqual(whSummary.totalValuationCost, 3270); // 70*45 + 15*8 = 3150 + 120
  });

  it('filters inventory transactions by searchQuery, type, warehouse, and date range', () => {
    const txTransfer = filterAndSortTransactions(
      mockTransactions,
      mockProducts,
      mockWarehouses,
      { type: 'transfer' }
    );
    assert.strictEqual(txTransfer.totalCount, 1);
    assert.strictEqual(txTransfer.filtered[0].id, 502);

    const txDate = filterAndSortTransactions(
      mockTransactions,
      mockProducts,
      mockWarehouses,
      { startDate: '2026-01-11', endDate: '2026-01-15' }
    );
    assert.strictEqual(txDate.totalCount, 1);
    assert.strictEqual(txDate.filtered[0].id, 502);
  });
});

describe('Phase UI-5B: Pure Client Validation Logic', () => {
  it('validates product creation payloads strictly', () => {
    const res1 = validateProductClientPayload({ name: 'A', sku: 'SKU-NEW' });
    assert.strictEqual(res1.valid, false);
    assert.match(res1.error || '', /Product name must be at least 2 characters/i);

    const res2 = validateProductClientPayload({ name: 'Valid Product', unitPrice: '-5.00' });
    assert.strictEqual(res2.valid, false);
    assert.match(res2.error || '', /Selling price must be a non-negative number/i);

    const existing: ProductRecord[] = [
      {
        id: 1,
        organizationId: 1,
        sku: 'PROD-100',
        name: 'Existing',
        category: 'Gen',
        purchasePrice: '10',
        unitPrice: '20',
        taxRate: '0',
        stockQuantity: 1,
        reservedQuantity: 0,
        reorderLevel: 1,
        isArchived: false,
        createdAt: '',
        updatedAt: '',
      },
    ];
    const res3 = validateProductClientPayload({ name: 'Another Prod', sku: 'PROD-100' }, existing);
    assert.strictEqual(res3.valid, false);
    assert.match(res3.error || '', /PROD-100.*already exists/i);
  });

  it('validates stock adjustment payloads with mandatory reasons and bounds', () => {
    const res1 = validateStockAdjustmentClientPayload(
      { type: 'in', quantity: 10, reason: 'ok' },
      50,
      0
    );
    assert.strictEqual(res1.valid, false);
    assert.match(res1.error || '', /mandatory reason/i);

    const res2 = validateStockAdjustmentClientPayload(
      { type: 'out', quantity: 60, reason: 'Customer order fulfillment' },
      50,
      10,
      false
    );
    assert.strictEqual(res2.valid, false);
    assert.match(res2.error || '', /only 40 units available/i);

    const res3 = validateStockAdjustmentClientPayload(
      { type: 'in', quantity: 25, reason: 'Warehouse stock count verification' },
      50,
      10,
      false
    );
    assert.strictEqual(res3.valid, true);
  });

  it('validates stock transfer payloads between warehouses', () => {
    const res1 = validateStockTransferClientPayload(
      {
        productId: 1,
        fromWarehouseId: 10,
        toWarehouseId: 10,
        quantity: 5,
        reason: 'Rebalancing inventory stock',
      },
      20
    );
    assert.strictEqual(res1.valid, false);
    assert.match(res1.error || '', /Source and destination warehouses must be different/i);

    const res2 = validateStockTransferClientPayload(
      {
        productId: 1,
        fromWarehouseId: 10,
        toWarehouseId: 20,
        quantity: 50,
        reason: 'Rebalancing inventory stock',
      },
      15,
      false
    );
    assert.strictEqual(res2.valid, false);
    assert.match(res2.error || '', /Insufficient stock in source warehouse/i);

    const res3 = validateStockTransferClientPayload(
      {
        productId: 1,
        fromWarehouseId: 10,
        toWarehouseId: 20,
        quantity: 10,
        reason: 'Rebalancing inventory stock',
      },
      15,
      false
    );
    assert.strictEqual(res3.valid, true);
  });
});

describe('Phase UI-5B: CSV Parsing & Formula Injection Neutralization', () => {
  it('parses RFC-4180 CSV text with headers, commas in quotes, and UTF-8 BOM', () => {
    const rawCsv =
      '\uFEFF"SKU","Product Name","Category","Purchase Price","Unit Price","Reorder Level"\n' +
      '"SKU-001","Ergonomic Keyboard, Split","Electronics","45.00","89.99","10"\n' +
      '"SKU-002","Mouse Pad ""Pro"" Edition","Accessories","5.00","15.00","20"\n';

    const parsed = parseProductsCsvText(rawCsv);
    assert.strictEqual(parsed.errors.length, 0);
    assert.strictEqual(parsed.rows.length, 2);
    assert.strictEqual(parsed.rows[0].sku, 'SKU-001');
    assert.strictEqual(parsed.rows[0].name, 'Ergonomic Keyboard, Split');
    assert.strictEqual(parsed.rows[0].purchasePrice, '45.00');
    assert.strictEqual(parsed.rows[1].name, 'Mouse Pad "Pro" Edition');
  });

  it('detects and skips in-file duplicate SKUs in CSV imports', () => {
    const duplicateCsv =
      'SKU,Name,Unit Price\n' +
      'DUP-1,Item One,10.00\n' +
      'DUP-1,Item Two,20.00\n' +
      'DUP-2,Item Three,30.00\n';

    const parsed = parseProductsCsvText(duplicateCsv);
    assert.strictEqual(parsed.rows.length, 2);
    assert.strictEqual(parsed.skippedDuplicates.length, 1);
    assert.strictEqual(parsed.skippedDuplicates[0], 'DUP-1');
  });

  it('rejects CSV files exceeding 512 KB byte limit or 500-row limit', () => {
    const hugeCsv = 'SKU,Name\n' + 'A'.repeat(520 * 1024);
    const parsedBytes = parseProductsCsvText(hugeCsv, MAX_CSV_BYTES);
    assert.strictEqual(parsedBytes.rows.length, 0);
    assert.match(parsedBytes.errors[0], /exceeds the maximum allowed limit/i);

    const tooManyRows =
      'SKU,Name,Unit Price\n' +
      Array.from({ length: 501 }, (_, i) => `SKU-${i},Product ${i},10.00`).join('\n');
    const parsedRows = parseProductsCsvText(tooManyRows);
    assert.strictEqual(parsedRows.rows.length, 0);
    assert.match(parsedRows.errors[0], /Maximum 500 products/i);
  });

  it('strictly neutralizes spreadsheet formula injection in CSV exports', () => {
    assert.strictEqual(sanitizeCsvCell('=SUM(A1:A10)'), "'=SUM(A1:A10)");
    assert.strictEqual(sanitizeCsvCell('+12345678'), "'+12345678");
    assert.strictEqual(sanitizeCsvCell('-cmd|/C calc'), "'-cmd|/C calc");
    assert.strictEqual(sanitizeCsvCell('@cmd'), "'@cmd");
    assert.strictEqual(
      sanitizeCsvCell('   =HYPERLINK("http://evil.com")'),
      `'   =HYPERLINK("http://evil.com")`
    );
    assert.strictEqual(sanitizeCsvCell('Standard Clean SKU-100'), 'Standard Clean SKU-100');

    const maliciousProducts: ProductRecord[] = [
      {
        id: 99,
        organizationId: 1,
        sku: '=DDE("cmd";"";"calc")',
        name: '+HYPERLINK("http://attacker.com")',
        category: '-NegativeCat',
        purchasePrice: '10.00',
        unitPrice: '20.00',
        taxRate: '0.00',
        stockQuantity: 10,
        reservedQuantity: 0,
        reorderLevel: 5,
        isArchived: false,
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01',
      },
    ];

    const productsCsv = buildProductsCsvContent(maliciousProducts);
    assert.ok(productsCsv.includes("'=DDE"));
    assert.ok(productsCsv.includes("'+HYPERLINK"));
    assert.ok(productsCsv.includes("'-NegativeCat"));

    const txCsv = buildInventoryTransactionsCsvContent(
      [
        {
          id: 1,
          organizationId: 1,
          productId: 99,
          type: 'adjustment',
          quantity: 5,
          unitCost: '10.00',
          reason: '@evil_macro()',
          actorEmail: 'ops@nexora.test',
          createdAt: '2026-01-01T00:00:00Z',
        },
      ],
      maliciousProducts,
      []
    );
    assert.ok(txCsv.includes("'@evil_macro()"));
  });
});

describe('Phase UI-5B: RBAC Permission Resolution & SSR UI Guards', () => {
  it('resolves permissions matching server verifyTenantAccess and fails closed for missing/malformed non-owner rows', () => {
    const ownerPerms = resolveInventoryPermissions(null, 'owner');
    assert.deepStrictEqual(ownerPerms, {
      canView: true,
      canCreate: true,
      canEdit: true,
      canDelete: true,
    });

    const superAdminPerms = resolveInventoryPermissions(
      { userProfile: { isSuperAdmin: true }, permissions: [] },
      'employee'
    );
    assert.deepStrictEqual(superAdminPerms, {
      canView: true,
      canCreate: true,
      canEdit: true,
      canDelete: true,
    });

    // Missing/empty permissions fail closed for non-owners
    for (const role of ['admin', 'manager', 'employee', ''] as const) {
      assert.deepStrictEqual(resolveInventoryPermissions(null, role), {
        canView: false,
        canCreate: false,
        canEdit: false,
        canDelete: false,
      });
    }

    // Malformed non-boolean permission entries fail closed
    assert.deepStrictEqual(
      resolveInventoryPermissions(
        {
          permissions: [
            {
              role: 'employee',
              moduleKey: 'products-inventory',
              canView: 'true',
              canCreate: 1,
              canEdit: {},
              canDelete: false,
            },
          ],
        },
        'employee'
      ),
      { canView: false, canCreate: false, canEdit: false, canDelete: false }
    );

    // Valid custom row resolves accurately
    const managerPerms = resolveInventoryPermissions(
      {
        permissions: [
          {
            role: 'manager',
            moduleKey: 'products-inventory',
            canView: true,
            canCreate: true,
            canEdit: true,
            canDelete: false,
          },
        ],
      },
      'manager'
    );
    assert.deepStrictEqual(managerPerms, {
      canView: true,
      canCreate: true,
      canEdit: true,
      canDelete: false,
    });
  });

  it('hides write actions for read-only employees in rendered UI markup', () => {
    const baseCtx: WorkspaceContextValue = {
      userProfile: { id: 1, uid: 'u1', email: 'emp@test.io', fullName: 'Emp', isSuperAdmin: false },
      activeOrg: { id: 1, name: 'Test Org', slug: 'test-org', currency: 'USD', allowNegativeStock: false },
      organizations: [],
      effectiveRole: 'employee',
      actualRole: 'employee',
      bundle: {
        organization: { id: 1, name: 'Test Org', currency: 'USD' },
        products: [
          {
            id: 10,
            organizationId: 1,
            sku: 'SKU-EMP-1',
            name: 'Read-Only Keyboard',
            category: 'Hardware',
            purchasePrice: '20.00',
            unitPrice: '50.00',
            taxRate: '0.00',
            stockQuantity: 30,
            reservedQuantity: 0,
            reorderLevel: 5,
            isArchived: false,
            createdAt: '2026-01-01T00:00:00Z',
            updatedAt: '2026-01-01T00:00:00Z',
          },
        ],
        warehouses: [],
        warehouseStock: [],
        inventoryTransactions: [],
        suppliers: [],
        purchaseOrders: [],
        purchaseOrderItems: [],
        goodsReceipts: [],
        purchaseReturns: [],
        supplierPayments: [],
        permissions: [
          {
            role: 'employee',
            moduleKey: 'products-inventory',
            canView: true,
            canCreate: false,
            canEdit: false,
            canDelete: false,
          },
        ],
      },
      loading: false,
      refreshBundle: async () => {},
      switchOrganization: async () => {},
      apiRequest: async () => ({}),
      updateOrgSettings: async () => {},
      formatCurrency: (val: any) => `$${Number(val || 0).toFixed(2)}`,
    } as unknown as WorkspaceContextValue;

    const empHtml = renderToStaticMarkup(
      React.createElement(
        WorkspaceContext.Provider,
        { value: baseCtx },
        React.createElement(InventoryPurchaseModuleView)
      )
    );
    assert.ok(empHtml.includes('Read-Only Keyboard'));
    assert.strictEqual(empHtml.includes('Add Product'), false);
    assert.strictEqual(empHtml.includes('Import CSV'), false);
  });
});

describe('Phase UI-5B: End-to-End Server & Database Integration', () => {
  let server: Server;
  let baseUrl: string;

  let testOrgAId: number;
  let testOrgBId: number;
  let adminUserId: number;
  let empUserId: number;
  let orgBOwnerId: number;

  const adminUid = `inv-admin-uid-${Date.now()}`;
  const adminEmail = `inv-admin-${Date.now()}@nexora.test`;
  const empUid = `inv-emp-uid-${Date.now()}`;
  const empEmail = `inv-emp-${Date.now()}@nexora.test`;
  const orgBOwnerUid = `inv-orgb-uid-${Date.now()}`;
  const orgBOwnerEmail = `inv-orgb-${Date.now()}@nexora.test`;

  let warehouseAId: number;
  let warehouseBId: number;
  let createdProductId: number;
  const createdProductSku = `SKU-E2E-${Date.now()}`;

  before(async () => {
    process.env.NODE_ENV = 'test';
    const app = await createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        const port = typeof addr === 'object' && addr ? addr.port : 3000;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });

    setTokenVerifierForTesting(async (token: string) => {
      if (token === 'INV_ADMIN_TOKEN') {
        return { uid: adminUid, email: adminEmail, email_verified: true } as any;
      }
      if (token === 'INV_EMP_TOKEN') {
        return { uid: empUid, email: empEmail, email_verified: true } as any;
      }
      if (token === 'INV_ORGB_TOKEN') {
        return { uid: orgBOwnerUid, email: orgBOwnerEmail, email_verified: true } as any;
      }
      throw new Error('Invalid test token');
    });

    const [orgA] = await db
      .insert(organizations)
      .values({
        name: 'Inventory Test Org A',
        slug: `inv-org-a-${Date.now()}`,
        currency: 'USD',
        allowNegativeStock: false,
      })
      .returning();
    testOrgAId = orgA.id;

    const [orgB] = await db
      .insert(organizations)
      .values({
        name: 'Inventory Test Org B',
        slug: `inv-org-b-${Date.now()}`,
        currency: 'USD',
        allowNegativeStock: false,
      })
      .returning();
    testOrgBId = orgB.id;

    const [adminUser] = await db
      .insert(users)
      .values({ uid: adminUid, email: adminEmail, fullName: 'Inv Admin' })
      .returning();
    adminUserId = adminUser.id;

    const [empUser] = await db
      .insert(users)
      .values({ uid: empUid, email: empEmail, fullName: 'Inv Employee' })
      .returning();
    empUserId = empUser.id;

    const [orgBOwner] = await db
      .insert(users)
      .values({ uid: orgBOwnerUid, email: orgBOwnerEmail, fullName: 'Org B Owner' })
      .returning();
    orgBOwnerId = orgBOwner.id;

    await db.insert(organizationMemberships).values([
      { organizationId: testOrgAId, userId: adminUserId, role: 'owner' },
      { organizationId: testOrgAId, userId: empUserId, role: 'employee' },
      { organizationId: testOrgBId, userId: orgBOwnerId, role: 'owner' },
    ]);

    // Seed read-only employee permission for products-inventory in Org A
    await db.insert(rolesPermissions).values({
      organizationId: testOrgAId,
      role: 'employee',
      moduleKey: 'products-inventory',
      canView: true,
      canCreate: false,
      canEdit: false,
      canDelete: false,
    });

    const [whA] = await db
      .insert(warehouses)
      .values({
        organizationId: testOrgAId,
        code: `WH-A-${Date.now().toString().slice(-4)}`,
        name: 'Warehouse Alpha',
        location: 'Building 1, Logistics Hub',
        isDefault: true,
      })
      .returning();
    warehouseAId = whA.id;

    const [whB] = await db
      .insert(warehouses)
      .values({
        organizationId: testOrgAId,
        code: `WH-B-${Date.now().toString().slice(-4)}`,
        name: 'Warehouse Beta',
        location: 'Building 2, West Center',
        isDefault: false,
      })
      .returning();
    warehouseBId = whB.id;
  });

  after(async () => {
    try {
      await db
        .delete(auditLogs)
        .where(inArray(auditLogs.organizationId, [testOrgAId, testOrgBId]));
      await db
        .delete(inventoryTransactions)
        .where(inArray(inventoryTransactions.organizationId, [testOrgAId, testOrgBId]));
      await db
        .delete(orderItems)
        .where(inArray(orderItems.organizationId, [testOrgAId, testOrgBId]));
      await db
        .delete(orders)
        .where(inArray(orders.organizationId, [testOrgAId, testOrgBId]));
      await db
        .delete(purchaseReturns)
        .where(inArray(purchaseReturns.organizationId, [testOrgAId, testOrgBId]));
      await db
        .delete(goodsReceipts)
        .where(inArray(goodsReceipts.organizationId, [testOrgAId, testOrgBId]));
      await db
        .delete(purchaseOrderItems)
        .where(inArray(purchaseOrderItems.organizationId, [testOrgAId, testOrgBId]));
      await db
        .delete(purchaseOrders)
        .where(inArray(purchaseOrders.organizationId, [testOrgAId, testOrgBId]));
      await db
        .delete(suppliers)
        .where(inArray(suppliers.organizationId, [testOrgAId, testOrgBId]));
      await db
        .delete(customers)
        .where(inArray(customers.organizationId, [testOrgAId, testOrgBId]));
      await db
        .delete(warehouseStock)
        .where(inArray(warehouseStock.organizationId, [testOrgAId, testOrgBId]));
      await db.delete(warehouses).where(inArray(warehouses.organizationId, [testOrgAId, testOrgBId]));
      await db.delete(products).where(inArray(products.organizationId, [testOrgAId, testOrgBId]));
      await db
        .delete(storageFiles)
        .where(inArray(storageFiles.organizationId, [testOrgAId, testOrgBId]));
      await db
        .delete(rolesPermissions)
        .where(inArray(rolesPermissions.organizationId, [testOrgAId, testOrgBId]));
      await db
        .delete(organizationMemberships)
        .where(inArray(organizationMemberships.organizationId, [testOrgAId, testOrgBId]));
      await db.delete(organizations).where(inArray(organizations.id, [testOrgAId, testOrgBId]));
      await db.delete(users).where(inArray(users.id, [adminUserId, empUserId, orgBOwnerId]));
    } catch {
      // ignore cleanup errors on teardown
    }

    setTokenVerifierForTesting(null);
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('rejects unauthenticated and unauthorized RBAC requests to inventory endpoints', async () => {
    const unauthRes = await fetch(`${baseUrl}/api/organizations/${testOrgAId}/products`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Unauthenticated Product', sku: 'UNAUTH-SKU' }),
    });
    assert.strictEqual(unauthRes.status, 401);

    // Read-only employee blocked from creating product (403)
    const empCreateRes = await fetch(`${baseUrl}/api/organizations/${testOrgAId}/products`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer INV_EMP_TOKEN',
      },
      body: JSON.stringify({ name: 'Forbidden Product', sku: 'FORBID-SKU' }),
    });
    assert.strictEqual(empCreateRes.status, 403);

    // Pre-parse auth blocks unauthenticated oversized CSV import with 401 before body parsing
    const unauthCsvRes = await fetch(
      `${baseUrl}/api/organizations/${testOrgAId}/products/import-csv`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'text/csv' },
        body: 'SKU,Name\nBAD,Unauth\n',
      }
    );
    assert.strictEqual(unauthCsvRes.status, 401);
  });

  it('creates product and automatically records opening stock in default warehouse', async () => {
    const res = await fetch(`${baseUrl}/api/organizations/${testOrgAId}/products`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer INV_ADMIN_TOKEN',
      },
      body: JSON.stringify({
        sku: createdProductSku,
        name: 'High Precision Sensor',
        category: 'Hardware',
        purchasePrice: '50.00',
        unitPrice: '120.00',
        taxRate: '8.00',
        stockQuantity: 100,
        reorderLevel: 20,
        warehouseId: warehouseAId,
      }),
    });

    assert.strictEqual(res.status, 201);
    const body = await res.json();
    assert.ok(body.product);
    assert.strictEqual(body.product.stockQuantity, 100);
    createdProductId = body.product.id;

    const whStock = await db
      .select()
      .from(warehouseStock)
      .where(
        and(
          eq(warehouseStock.organizationId, testOrgAId),
          eq(warehouseStock.warehouseId, warehouseAId),
          eq(warehouseStock.productId, createdProductId)
        )
      );
    assert.strictEqual(whStock.length, 1);
    assert.strictEqual(whStock[0].quantity, 100);
  });

  it('strictly rejects duplicate SKU on product creation with 409 Conflict', async () => {
    const res = await fetch(`${baseUrl}/api/organizations/${testOrgAId}/products`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer INV_ADMIN_TOKEN',
      },
      body: JSON.stringify({
        sku: createdProductSku,
        name: 'Duplicate SKU Product',
        purchasePrice: '10.00',
        unitPrice: '20.00',
      }),
    });

    assert.strictEqual(res.status, 409);
    const body = await res.json();
    assert.strictEqual(body.code, 'DUPLICATE_PRODUCT_SKU');
  });

  it('records stock adjustment (deduction) and updates inventory ledger', async () => {
    const res = await fetch(
      `${baseUrl}/api/organizations/${testOrgAId}/products/${createdProductId}/stock-adjustments`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer INV_ADMIN_TOKEN',
        },
        body: JSON.stringify({
          type: 'out',
          quantity: 25,
          warehouseId: warehouseAId,
          reason: 'Defective batch quarantined during inspection',
        }),
      }
    );

    assert.strictEqual(res.status, 201);
    const body = await res.json();
    assert.strictEqual(body.product.stockQuantity, 75); // 100 - 25

    const txs = await db
      .select()
      .from(inventoryTransactions)
      .where(
        and(
          eq(inventoryTransactions.organizationId, testOrgAId),
          eq(inventoryTransactions.productId, createdProductId)
        )
      );
    assert.ok(txs.length >= 2);
    const outTx = txs.find((t) => t.type === 'out');
    assert.ok(outTx);
    assert.strictEqual(outTx.quantity, 25);
    assert.strictEqual(outTx.reason, 'Defective batch quarantined during inspection');
  });

  it('performs atomic inter-warehouse stock transfer with source debit and destination credit', async () => {
    const res = await fetch(
      `${baseUrl}/api/organizations/${testOrgAId}/warehouses/transfers`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer INV_ADMIN_TOKEN',
        },
        body: JSON.stringify({
          productId: createdProductId,
          fromWarehouseId: warehouseAId,
          toWarehouseId: warehouseBId,
          quantity: 30,
          reason: 'Inter-facility inventory balancing for customer deliveries',
        }),
      }
    );

    assert.strictEqual(res.status, 201);
    const body = await res.json();
    assert.strictEqual(body.transaction.type, 'transfer');
    assert.strictEqual(body.transaction.quantity, 30);

    const [srcRow] = await db
      .select()
      .from(warehouseStock)
      .where(
        and(
          eq(warehouseStock.organizationId, testOrgAId),
          eq(warehouseStock.warehouseId, warehouseAId),
          eq(warehouseStock.productId, createdProductId)
        )
      );
    const [dstRow] = await db
      .select()
      .from(warehouseStock)
      .where(
        and(
          eq(warehouseStock.organizationId, testOrgAId),
          eq(warehouseStock.warehouseId, warehouseBId),
          eq(warehouseStock.productId, createdProductId)
        )
      );
    assert.strictEqual(srcRow.quantity, 45); // 75 - 30
    assert.strictEqual(dstRow.quantity, 30); // 0 + 30

    const [prod] = await db.select().from(products).where(eq(products.id, createdProductId));
    assert.strictEqual(prod.stockQuantity, 75);
  });

  it('enforces cross-tenant isolation on product edit and warehouse updates', async () => {
    const crossProdEdit = await fetch(
      `${baseUrl}/api/organizations/${testOrgBId}/products/${createdProductId}`,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer INV_ORGB_TOKEN',
        },
        body: JSON.stringify({
          name: 'Tampered Product',
          sku: createdProductSku,
          purchasePrice: '10.00',
          unitPrice: '20.00',
        }),
      }
    );
    assert.strictEqual(crossProdEdit.status, 404);

    const crossWhUpdate = await fetch(
      `${baseUrl}/api/organizations/${testOrgBId}/warehouses/${warehouseBId}`,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer INV_ORGB_TOKEN',
        },
        body: JSON.stringify({
          name: 'Cross Tenant Hijack',
          location: 'Remote',
        }),
      }
    );
    assert.strictEqual(crossWhUpdate.status, 404);
  });

  it('updates warehouse details via PUT route handler', async () => {
    const res = await fetch(
      `${baseUrl}/api/organizations/${testOrgAId}/warehouses/${warehouseBId}`,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer INV_ADMIN_TOKEN',
        },
        body: JSON.stringify({
          name: 'Warehouse Beta (Expanded)',
          location: 'Building 2B, West Logistics Center',
          managerName: 'Sarah Jenkins',
        }),
      }
    );

    assert.strictEqual(res.status, 200);
    const body = await res.json();
    assert.strictEqual(body.warehouse.name, 'Warehouse Beta (Expanded)');
    assert.strictEqual(body.warehouse.managerName, 'Sarah Jenkins');
  });

  it('imports products via scoped CSV import route with pre-parse auth and enforces 413 limits', async () => {
    const testSku = `CSV-IMP-${Date.now()}`;
    const csvData =
      'SKU,Name,Category,Purchase Price,Unit Price,Tax Rate,Stock Quantity,Reorder Level\n' +
      `${testSku},"Imported USB Adapter",Electronics,12.00,24.99,5.00,40,10\n`;

    const res = await fetch(
      `${baseUrl}/api/organizations/${testOrgAId}/products/import-csv`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'text/csv',
          Authorization: 'Bearer INV_ADMIN_TOKEN',
        },
        body: csvData,
      }
    );

    assert.strictEqual(res.status, 201);
    const body = await res.json();
    assert.strictEqual(body.importedCount, 1);
    assert.strictEqual(body.products[0].sku, testSku);

    // Verify 413 for > 512KB CSV payload
    const oversizedCsv = 'SKU,Name\n' + 'B'.repeat(530 * 1024);
    const oversizedRes = await fetch(
      `${baseUrl}/api/organizations/${testOrgAId}/products/import-csv`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'text/csv',
          Authorization: 'Bearer INV_ADMIN_TOKEN',
        },
        body: oversizedCsv,
      }
    );
    assert.strictEqual(oversizedRes.status, 413);
  });

  it('archives and restores a product via PUT endpoint', async () => {
    const archiveRes = await fetch(
      `${baseUrl}/api/organizations/${testOrgAId}/products/${createdProductId}`,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer INV_ADMIN_TOKEN',
        },
        body: JSON.stringify({
          name: 'High Precision Sensor',
          sku: createdProductSku,
          purchasePrice: '50.00',
          unitPrice: '120.00',
          isArchived: true,
        }),
      }
    );
    assert.strictEqual(archiveRes.status, 200);
    const archiveBody = await archiveRes.json();
    assert.strictEqual(archiveBody.product.isArchived, true);

    const restoreRes = await fetch(
      `${baseUrl}/api/organizations/${testOrgAId}/products/${createdProductId}`,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer INV_ADMIN_TOKEN',
        },
        body: JSON.stringify({
          name: 'High Precision Sensor',
          sku: createdProductSku,
          purchasePrice: '50.00',
          unitPrice: '120.00',
          isArchived: false,
        }),
      }
    );
    assert.strictEqual(restoreRes.status, 200);
    const restoreBody = await restoreRes.json();
    assert.strictEqual(restoreBody.product.isArchived, false);
  });

  // ============================================================================
  // PHASE UI-5B.2: REMEDIATION REGRESSION TESTS (F-01 THROUGH F-12)
  // ============================================================================

  it('F-01: redacts internal inventory, supplier cost, and procurement logs when products-inventory:view is denied', () => {
    const rawBundle = {
      products: [
        {
          id: 1,
          organizationId: 10,
          sku: 'SEC-001',
          barcode: '123456',
          name: 'Confidential Hardware',
          category: 'Hardware',
          description: 'Internal spec',
          imageUrl: 'https://example.com/img.png',
          purchasePrice: '120.00',
          unitPrice: '350.00',
          taxRate: '18.00',
          stockQuantity: 50,
          reservedQuantity: 5,
          reorderLevel: 10,
          isArchived: false,
        },
      ],
      warehouses: [{ id: 1, name: 'Main Vault' }],
      warehouseStock: [{ id: 1, warehouseId: 1, productId: 1, quantity: 50 }],
      inventoryTransactions: [{ id: 1, productId: 1, type: 'in', quantity: 50 }],
      suppliers: [{ id: 1, name: 'Secret Vendor' }],
      purchaseOrders: [{ id: 1, poNumber: 'PO-1', supplierId: 1 }],
      purchaseOrderItems: [{ id: 1, purchaseOrderId: 1, productId: 1 }],
      goodsReceipts: [{ id: 1, purchaseOrderId: 1 }],
      purchaseReturns: [{ id: 1, purchaseOrderId: 1 }],
      supplierPayments: [{ id: 1, supplierId: 1, amount: '500.00' }],
      auditLogs: [
        { id: 1, entityType: 'product', action: 'PRODUCT_CREATED', metadataJson: '{"purchasePrice":"120.00"}' },
        { id: 2, entityType: 'warehouse', action: 'WAREHOUSE_CREATED', metadataJson: '{}' },
        { id: 3, entityType: 'purchase_order', action: 'PO_CREATED', metadataJson: '{}' },
        { id: 4, entityType: 'invoice', action: 'INVOICE_ISSUED', metadataJson: '{}' },
      ],
    };

    // Case 1: Sales/Invoices view allowed, inventory denied -> minimal commercial projection only (no purchasePrice/stockQuantity)
    const salesOnlyFiltered = filterBundleByRolePermissions(
      {
        ...rawBundle,
        permissions: [
          { role: 'employee', moduleKey: 'products-inventory', canView: false },
          { role: 'employee', moduleKey: 'sales-orders', canView: true },
        ],
      },
      'employee'
    );
    assert.strictEqual(salesOnlyFiltered.warehouses.length, 0);
    assert.strictEqual(salesOnlyFiltered.warehouseStock.length, 0);
    assert.strictEqual(salesOnlyFiltered.inventoryTransactions.length, 0);
    assert.strictEqual(salesOnlyFiltered.suppliers.length, 0);
    assert.strictEqual(salesOnlyFiltered.purchaseOrders.length, 0);
    assert.strictEqual(salesOnlyFiltered.purchaseOrderItems.length, 0);
    assert.strictEqual(salesOnlyFiltered.goodsReceipts.length, 0);
    assert.strictEqual(salesOnlyFiltered.purchaseReturns.length, 0);
    assert.strictEqual(salesOnlyFiltered.supplierPayments.length, 0);
    assert.deepStrictEqual(
      salesOnlyFiltered.auditLogs.map((l: any) => l.id),
      [4]
    );
    assert.strictEqual(salesOnlyFiltered.products.length, 1);
    assert.strictEqual(salesOnlyFiltered.products[0].sku, 'SEC-001');
    assert.strictEqual(salesOnlyFiltered.products[0].unitPrice, '350.00');
    assert.strictEqual('purchasePrice' in salesOnlyFiltered.products[0], false);
    assert.strictEqual('stockQuantity' in salesOnlyFiltered.products[0], false);
    assert.strictEqual('reservedQuantity' in salesOnlyFiltered.products[0], false);

    // Case 2: Neither inventory nor commercial modules allowed -> products completely stripped
    const noAccessFiltered = filterBundleByRolePermissions(
      {
        ...rawBundle,
        permissions: [
          { role: 'employee', moduleKey: 'products-inventory', canView: false },
          { role: 'employee', moduleKey: 'sales-orders', canView: false },
          { role: 'employee', moduleKey: 'quotations-invoices', canView: false },
        ],
      },
      'employee'
    );
    assert.strictEqual(noAccessFiltered.products.length, 0);
  });

  it('F-02: enforces products-inventory storage upload/download RBAC, scoped 8MB JSON limit, and blocks SVG/XSS image URLs', async () => {
    // 1. Grant an employee ONLY products-inventory create/view (NO overview permission)
    await db
      .update(rolesPermissions)
      .set({ canView: true, canCreate: true, canEdit: false, canDelete: false })
      .where(
        and(
          eq(rolesPermissions.organizationId, testOrgAId),
          eq(rolesPermissions.role, 'employee'),
          eq(rolesPermissions.moduleKey, 'products-inventory')
        )
      );

    setStorageAdapterForTesting({
      putObject: async () => {},
      getSignedDownloadUrl: async ({ objectKey }) => `https://mock-r2.local/${objectKey}`,
      deleteObject: async () => {},
    });

    try {
      // Employee without module=products-inventory tries overview upload -> 403 Forbidden
      const overviewDeniedRes = await fetch(`${baseUrl}/api/organizations/${testOrgAId}/storage/upload`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer INV_EMP_TOKEN',
        },
        body: JSON.stringify({
          filename: 'p.png',
          mimeType: 'image/png',
          base64Data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64'),
        }),
      });
      assert.strictEqual(overviewDeniedRes.status, 403);

      // Employee with module=products-inventory passes RBAC and accepts >256KB payload into validation
      // SVG blocked cleanly with 400 DISALLOWED_MIME
      const svgUploadRes = await fetch(
        `${baseUrl}/api/organizations/${testOrgAId}/storage/upload?module=products-inventory`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer INV_EMP_TOKEN',
          },
          body: JSON.stringify({
            filename: 'evil.svg',
            mimeType: 'image/svg+xml',
            base64Data: Buffer.from('<svg onload="alert(1)"></svg>').toString('base64'),
          }),
        }
      );
      assert.strictEqual(svgUploadRes.status, 400);
      const svgErr = await svgUploadRes.json();
      assert.strictEqual(svgErr.code, 'DISALLOWED_MIME');

      // Scoped > 256KB PNG passes JSON body limit (not 413 at global 256kb)
      const largeBase64 = 'A'.repeat(350 * 1024);
      const largeAttemptRes = await fetch(
        `${baseUrl}/api/organizations/${testOrgAId}/storage/upload?module=products-inventory`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer INV_EMP_TOKEN',
          },
          body: JSON.stringify({
            filename: 'spoof.png',
            mimeType: 'image/png',
            base64Data: largeBase64,
          }),
        }
      );
      assert.strictEqual(largeAttemptRes.status, 400); // Reached signature validator rather than 413 256kb block

      // Real PNG upload into PGlite storage_files + download URL authorization check
      const validPngRes = await fetch(
        `${baseUrl}/api/organizations/${testOrgAId}/storage/upload?module=products-inventory`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer INV_EMP_TOKEN',
          },
          body: JSON.stringify({
            filename: 'product-real.png',
            mimeType: 'image/png',
            base64Data: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02]).toString('base64'),
          }),
        }
      );
      assert.strictEqual(validPngRes.status, 201);
      const uploadedFile = (await validPngRes.json()).file;
      assert.strictEqual(uploadedFile.moduleKey, 'products-inventory');

      // Employee with products-inventory:view downloads real uploaded product file -> 200
      const dlRes = await fetch(`${baseUrl}/api/organizations/${testOrgAId}/storage/download/${uploadedFile.id}`, {
        headers: { Authorization: 'Bearer INV_EMP_TOKEN' },
      });
      assert.strictEqual(dlRes.status, 200);
      assert.ok((await dlRes.json()).signedUrl.includes(`mod_products-inventory/`));

      // Missing ID returns exact 404 FILE_NOT_FOUND
      const missingDlRes = await fetch(`${baseUrl}/api/organizations/${testOrgAId}/storage/download/999999`, {
        headers: { Authorization: 'Bearer INV_EMP_TOKEN' },
      });
      assert.strictEqual(missingDlRes.status, 404);

      // Revoking products-inventory:view blocks storage/download with 403
      await db
        .update(rolesPermissions)
        .set({ canView: false })
        .where(
          and(
            eq(rolesPermissions.organizationId, testOrgAId),
            eq(rolesPermissions.role, 'employee'),
            eq(rolesPermissions.moduleKey, 'products-inventory')
          )
        );
      const deniedDlRes = await fetch(`${baseUrl}/api/organizations/${testOrgAId}/storage/download/${uploadedFile.id}`, {
        headers: { Authorization: 'Bearer INV_EMP_TOKEN' },
      });
      assert.strictEqual(deniedDlRes.status, 403);

      // Unsafe javascript:/data: imageUrl rejected on product creation
      const unsafeImgRes = await fetch(`${baseUrl}/api/organizations/${testOrgAId}/products`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer INV_ADMIN_TOKEN',
        },
        body: JSON.stringify({
          name: 'Bad Image Product',
          sku: `IMG-BAD-${Date.now()}`,
          imageUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
          purchasePrice: '10',
          unitPrice: '20',
        }),
      });
      assert.strictEqual(unsafeImgRes.status, 400);
      const unsafeImgBody = await unsafeImgRes.json();
      assert.strictEqual(unsafeImgBody.code, 'INVALID_IMAGE_URL');

      // Cross-org storage reference URL rejected on product creation
      const crossOrgImgRes = await fetch(`${baseUrl}/api/organizations/${testOrgAId}/products`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer INV_ADMIN_TOKEN',
        },
        body: JSON.stringify({
          name: 'Cross Org Img Product',
          sku: `IMG-ORG-${Date.now()}`,
          imageUrl: `/api/organizations/${testOrgBId}/storage/download/1`,
          purchasePrice: '10',
          unitPrice: '20',
        }),
      });
      assert.strictEqual(crossOrgImgRes.status, 400);
      assert.strictEqual((await crossOrgImgRes.json()).code, 'INVALID_IMAGE_URL');
    } finally {
      setStorageAdapterForTesting(null);
      await db
        .update(rolesPermissions)
        .set({ canView: true, canCreate: false, canEdit: false, canDelete: false })
        .where(
          and(
            eq(rolesPermissions.organizationId, testOrgAId),
            eq(rolesPermissions.role, 'employee'),
            eq(rolesPermissions.moduleKey, 'products-inventory')
          )
        );
    }
  });

  it('F-03, F-06, F-07, F-08: enforces warehouse reservations, blocks direct reservedQuantity mutation, archived/inactive/decimal rejects, and returns transfer summary', async () => {
    // Product currently has 45 in warehouseA, 30 in warehouseB, total 75
    // 1. Direct reservedQuantity override via PUT rejected (400 PROTECTED_FIELD_MODIFICATION)
    const directResMutate = await fetch(
      `${baseUrl}/api/organizations/${testOrgAId}/products/${createdProductId}`,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer INV_ADMIN_TOKEN',
        },
        body: JSON.stringify({
          name: 'High Precision Sensor',
          sku: createdProductSku,
          purchasePrice: '50.00',
          unitPrice: '120.00',
          reservedQuantity: 99,
        }),
      }
    );
    assert.strictEqual(directResMutate.status, 400);
    assert.strictEqual((await directResMutate.json()).code, 'PROTECTED_FIELD_MODIFICATION');

    // 2. Decimal quantities rejected cleanly (400 INVALID_INTEGER)
    const decRes = await fetch(
      `${baseUrl}/api/organizations/${testOrgAId}/products/${createdProductId}/stock-adjustments`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer INV_ADMIN_TOKEN',
        },
        body: JSON.stringify({
          type: 'in',
          quantity: 2.5,
          warehouseId: warehouseAId,
          reason: 'Fractional rejection test',
        }),
      }
    );
    assert.strictEqual(decRes.status, 400);
    assert.strictEqual((await decRes.json()).code, 'INVALID_INTEGER');

    // 3. Warehouse-level reserve & release_reserve syncs warehouseStock.reservedQuantity and writes audit logs
    const reserveWhARes = await fetch(
      `${baseUrl}/api/organizations/${testOrgAId}/products/${createdProductId}/stock-adjustments`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer INV_ADMIN_TOKEN',
        },
        body: JSON.stringify({
          type: 'reserve',
          quantity: 10,
          warehouseId: warehouseAId,
          reason: 'Reserve units in Alpha for priority fulfillment',
        }),
      }
    );
    assert.strictEqual(reserveWhARes.status, 201);
    assert.strictEqual((await reserveWhARes.json()).product.reservedQuantity, 10);

    // Central/unallocated pool has 0 unallocated units (45 in A + 30 in B = 75), so central reserve must fail!
    const centralOverReserveRes = await fetch(
      `${baseUrl}/api/organizations/${testOrgAId}/products/${createdProductId}/stock-adjustments`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer INV_ADMIN_TOKEN',
        },
        body: JSON.stringify({
          type: 'reserve',
          quantity: 1,
          reason: 'Attempt central reserve against warehouse stock',
        }),
      }
    );
    assert.strictEqual(centralOverReserveRes.status, 400);
    assert.strictEqual((await centralOverReserveRes.json()).code, 'INSUFFICIENT_AVAILABLE_STOCK');

    // Over-transferring beyond warehouseA available (45 - 10 reserved = 35 available) must fail
    const overTransferRes = await fetch(`${baseUrl}/api/organizations/${testOrgAId}/warehouses/transfers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer INV_ADMIN_TOKEN',
      },
      body: JSON.stringify({
        productId: createdProductId,
        fromWarehouseId: warehouseAId,
        toWarehouseId: warehouseBId,
        quantity: 40,
        reason: 'Should fail due to 10 reserved in Alpha',
      }),
    });
    assert.strictEqual(overTransferRes.status, 400);
    assert.strictEqual((await overTransferRes.json()).code, 'INSUFFICIENT_WAREHOUSE_STOCK');

    // Valid transfer of 5 units returns { product, transaction, fromWarehouse, toWarehouse }
    const okTransferRes = await fetch(`${baseUrl}/api/organizations/${testOrgAId}/warehouses/transfers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer INV_ADMIN_TOKEN',
      },
      body: JSON.stringify({
        productId: createdProductId,
        fromWarehouseId: warehouseAId,
        toWarehouseId: warehouseBId,
        quantity: 5,
        reason: 'Transfer within available balance',
      }),
    });
    assert.strictEqual(okTransferRes.status, 201);
    const okTransferBody = await okTransferRes.json();
    assert.ok(okTransferBody.product);
    assert.strictEqual(okTransferBody.fromWarehouse?.id, warehouseAId);
    assert.strictEqual(okTransferBody.toWarehouse?.id, warehouseBId);

    const [srcWhStockAfter] = await db
      .select()
      .from(warehouseStock)
      .where(
        and(
          eq(warehouseStock.organizationId, testOrgAId),
          eq(warehouseStock.warehouseId, warehouseAId),
          eq(warehouseStock.productId, createdProductId)
        )
      );
    const [dstWhStockAfter] = await db
      .select()
      .from(warehouseStock)
      .where(
        and(
          eq(warehouseStock.organizationId, testOrgAId),
          eq(warehouseStock.warehouseId, warehouseBId),
          eq(warehouseStock.productId, createdProductId)
        )
      );
    assert.strictEqual(srcWhStockAfter.quantity, 40);
    assert.strictEqual(srcWhStockAfter.reservedQuantity, 10);
    assert.strictEqual(dstWhStockAfter.quantity, 35);

    // Release 10 reserved units in warehouseA and verify filterAndSortTransactions supports release_reserve
    const releaseRes = await fetch(
      `${baseUrl}/api/organizations/${testOrgAId}/products/${createdProductId}/stock-adjustments`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer INV_ADMIN_TOKEN',
        },
        body: JSON.stringify({
          type: 'release_reserve',
          quantity: 10,
          warehouseId: warehouseAId,
          reason: 'Release test hold in Alpha',
        }),
      }
    );
    assert.strictEqual(releaseRes.status, 201);
    assert.strictEqual((await releaseRes.json()).product.reservedQuantity, 0);

    // Reservation audit logs present
    const resLogs = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.organizationId, testOrgAId),
          eq(auditLogs.entityType, 'product'),
          eq(auditLogs.entityId, String(createdProductId))
        )
      );
    assert.ok(resLogs.some((l) => l.action === 'INVENTORY_STOCK_RESERVED'));
    assert.ok(resLogs.some((l) => l.action === 'INVENTORY_RESERVATION_RELEASED'));

    // Archiving product blocks adjustments & transfers (PRODUCT_ARCHIVED)
    await fetch(`${baseUrl}/api/organizations/${testOrgAId}/products/${createdProductId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer INV_ADMIN_TOKEN',
      },
      body: JSON.stringify({
        name: 'High Precision Sensor',
        sku: createdProductSku,
        purchasePrice: '50.00',
        unitPrice: '120.00',
        isArchived: true,
      }),
    });

    const adjArchivedRes = await fetch(
      `${baseUrl}/api/organizations/${testOrgAId}/products/${createdProductId}/stock-adjustments`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer INV_ADMIN_TOKEN',
        },
        body: JSON.stringify({
          type: 'in',
          quantity: 5,
          warehouseId: warehouseAId,
          reason: 'Archived block check',
        }),
      }
    );
    assert.strictEqual(adjArchivedRes.status, 400);
    assert.strictEqual((await adjArchivedRes.json()).code, 'PRODUCT_ARCHIVED');

    // Restore product for subsequent tests
    await fetch(`${baseUrl}/api/organizations/${testOrgAId}/products/${createdProductId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer INV_ADMIN_TOKEN',
      },
      body: JSON.stringify({
        name: 'High Precision Sensor',
        sku: createdProductSku,
        purchasePrice: '50.00',
        unitPrice: '120.00',
        isArchived: false,
      }),
    });
  });

  it('F-04: syncs warehouseStock on explicit Sales Order & PO Return workflows, requires warehouse on multi-GRN returns, and leaves omitted SO warehouseId null', async () => {
    // 1. Create a customer + supplier (workflow setup to avoid hitting mutationApiLimiter 40 req/min ceiling)
    const cust = await upsertCustomerWorkflow(testOrgAId, adminUserId, adminEmail, {
      name: 'Warehouse Sync Buyer',
      email: `buyer-${Date.now()}@nexora.test`,
    });
    const custId = cust.id;

    // 2. Confirmed Sales Order with explicit warehouseId = warehouseBId (currently has 35)
    const soWithWhRes = await fetch(`${baseUrl}/api/organizations/${testOrgAId}/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer INV_ADMIN_TOKEN',
      },
      body: JSON.stringify({
        customerId: custId,
        customerName: 'Warehouse Sync Buyer',
        warehouseId: warehouseBId,
        status: 'confirmed',
        items: [
          {
            productId: createdProductId,
            productName: 'High Precision Sensor',
            quantity: 5,
            unitPrice: 120,
          },
        ],
      }),
    });
    assert.strictEqual(soWithWhRes.status, 201);
    const soId = (await soWithWhRes.json()).order.id;

    const [whBAfterSale] = await db
      .select()
      .from(warehouseStock)
      .where(
        and(
          eq(warehouseStock.organizationId, testOrgAId),
          eq(warehouseStock.warehouseId, warehouseBId),
          eq(warehouseStock.productId, createdProductId)
        )
      );
    assert.strictEqual(whBAfterSale.quantity, 30); // 35 - 5

    // Cancelling the order restores exact warehouseBId stock (30 -> 35)
    const cancelSoRes = await fetch(`${baseUrl}/api/organizations/${testOrgAId}/orders/${soId}/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer INV_ADMIN_TOKEN',
      },
      body: JSON.stringify({ status: 'cancelled' }),
    });
    assert.strictEqual(cancelSoRes.status, 200);

    const [whBAfterCancel] = await db
      .select()
      .from(warehouseStock)
      .where(
        and(
          eq(warehouseStock.organizationId, testOrgAId),
          eq(warehouseStock.warehouseId, warehouseBId),
          eq(warehouseStock.productId, createdProductId)
        )
      );
    assert.strictEqual(whBAfterCancel.quantity, 35);

    // 3. Multi-GRN PO requires explicit warehouseId on Purchase Return, then deducts that warehouse
    const sup = await upsertSupplierWorkflow(testOrgAId, adminUserId, adminEmail, {
      name: 'Return Test Supplier',
      email: `sup-${Date.now()}@nexora.test`,
    });
    const supId = sup.id;

    const poData = await createPurchaseOrderWorkflow(testOrgAId, adminUserId, adminEmail, {
      supplierId: supId,
      warehouseId: warehouseAId,
      status: 'submitted',
      items: [
        {
          productId: createdProductId,
          productName: 'High Precision Sensor',
          orderedQuantity: 10,
          unitCost: 50,
        },
      ],
    });
    const poItemId = poData.items[0].id;

    // Receive 4 into Alpha and 6 into Beta
    await receivePurchaseOrderGoodsWorkflow(
      testOrgAId,
      adminUserId,
      adminEmail,
      poData.purchaseOrder.id,
      { warehouseId: warehouseAId, items: [{ poItemId, receivedQuantity: 4 }] }
    );
    await receivePurchaseOrderGoodsWorkflow(
      testOrgAId,
      adminUserId,
      adminEmail,
      poData.purchaseOrder.id,
      { warehouseId: warehouseBId, items: [{ poItemId, receivedQuantity: 6 }] }
    );

    // Omitting warehouseId on confirmed Sales Order with catalog items rejects fail-closed when org has warehouses
    const [prodBeforeOmitted] = await db
      .select()
      .from(products)
      .where(eq(products.id, createdProductId));
    const soOmittedWhRes = await fetch(`${baseUrl}/api/organizations/${testOrgAId}/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer INV_ADMIN_TOKEN',
      },
      body: JSON.stringify({
        customerId: custId,
        customerName: 'Warehouse Sync Buyer',
        status: 'confirmed',
        items: [
          {
            productId: createdProductId,
            productName: 'High Precision Sensor',
            quantity: 1,
            unitPrice: 120,
          },
        ],
      }),
    });
    assert.strictEqual(soOmittedWhRes.status, 400);
    assert.strictEqual((await soOmittedWhRes.json()).code, 'WAREHOUSE_REQUIRED_FOR_FULFILLMENT');
    const [prodAfterOmitted] = await db
      .select()
      .from(products)
      .where(eq(products.id, createdProductId));
    assert.strictEqual(prodAfterOmitted.stockQuantity, prodBeforeOmitted.stockQuantity);

    // Return without warehouseId on multi-GRN PO must reject with 400 WAREHOUSE_REQUIRED_FOR_RETURN
    const ambigReturnRes = await fetch(
      `${baseUrl}/api/organizations/${testOrgAId}/purchase-orders/${poData.purchaseOrder.id}/returns`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer INV_ADMIN_TOKEN' },
        body: JSON.stringify({
          reason: 'Damaged units received',
          items: [{ poItemId, productId: createdProductId, returnQuantity: 2 }],
        }),
      }
    );
    assert.strictEqual(ambigReturnRes.status, 400);
    assert.strictEqual((await ambigReturnRes.json()).code, 'WAREHOUSE_REQUIRED_FOR_RETURN');

    // Return with explicit warehouseId = warehouseBId succeeds and deducts Beta (35 + 6 = 41 -> 39)
    const explicitReturnRes = await fetch(
      `${baseUrl}/api/organizations/${testOrgAId}/purchase-orders/${poData.purchaseOrder.id}/returns`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer INV_ADMIN_TOKEN' },
        body: JSON.stringify({
          warehouseId: warehouseBId,
          reason: 'Damaged units returned to supplier',
          items: [{ poItemId, productId: createdProductId, returnQuantity: 2 }],
        }),
      }
    );
    assert.strictEqual(explicitReturnRes.status, 201);

    const [whBAfterReturn] = await db
      .select()
      .from(warehouseStock)
      .where(
        and(
          eq(warehouseStock.organizationId, testOrgAId),
          eq(warehouseStock.warehouseId, warehouseBId),
          eq(warehouseStock.productId, createdProductId)
        )
      );
    assert.strictEqual(whBAfterReturn.quantity, 39);

    // 4. Unallocated negative variance surfaced in buildProduct360Profile (never clamped to 0)
    const varianceWarehouses: WarehouseRecord[] = [
      {
        id: 101,
        organizationId: 10,
        code: 'WH-VAR',
        name: 'Variance Hub',
        location: 'Austin',
        managerName: 'Ops',
        isDefault: true,
        status: 'active',
        createdAt: '',
      },
    ];
    const varianceProfile = buildProduct360Profile(
      1,
      [
        {
          id: 1,
          organizationId: 10,
          sku: 'VAR-1',
          name: 'Variance SKU',
          category: 'Gen',
          purchasePrice: '10',
          unitPrice: '20',
          taxRate: '0',
          stockQuantity: 10,
          reservedQuantity: 0,
          reorderLevel: 5,
          isArchived: false,
          createdAt: '',
          updatedAt: '',
        },
      ],
      varianceWarehouses,
      [
        {
          id: 1,
          organizationId: 10,
          warehouseId: 101,
          productId: 1,
          quantity: 18,
          reservedQuantity: 0,
          updatedAt: '',
        },
      ],
      [],
      false
    );
    assert.strictEqual(varianceProfile?.unallocatedStock, -8);
  });

  it('F-05: validates warehouse status enum, rejects duplicate codes with 409, and prevents archiving default or stocked warehouses', async () => {
    // 1. Invalid status rejected
    await assert.rejects(
      () =>
        upsertWarehouseWorkflow(testOrgAId, adminUserId, adminEmail, {
          code: `WH-BAD-${Date.now()}`,
          name: 'Bad Status Warehouse',
          location: 'Dock 1, Test Site',
          status: 'bogus_status',
        }),
      (err: any) => err?.statusCode === 400 && err?.code === 'INVALID_WAREHOUSE_STATUS'
    );

    // 2. Archiving non-empty secondary warehouse (warehouseB) rejected with 409 WAREHOUSE_NOT_EMPTY
    await assert.rejects(
      () =>
        upsertWarehouseWorkflow(
          testOrgAId,
          adminUserId,
          adminEmail,
          {
            name: 'Warehouse Beta (Expanded)',
            location: 'Building 2B, West Logistics Center',
            status: 'archived',
          },
          warehouseBId
        ),
      (err: any) => err?.statusCode === 409 && err?.code === 'WAREHOUSE_NOT_EMPTY'
    );

    // 3. Archiving default warehouse rejected with 400 DEFAULT_WAREHOUSE_ARCHIVE_FORBIDDEN
    await assert.rejects(
      () =>
        upsertWarehouseWorkflow(
          testOrgAId,
          adminUserId,
          adminEmail,
          {
            name: 'Warehouse Alpha',
            location: 'Building 1, Logistics Hub',
            status: 'archived',
          },
          warehouseAId
        ),
      (err: any) => err?.statusCode === 400 && err?.code === 'DEFAULT_WAREHOUSE_ARCHIVE_FORBIDDEN'
    );

    // 4. Create an empty third warehouse via HTTP, verify duplicate code 409, then archive cleanly via HTTP PUT
    const emptyWhCode = `WH-EMPTY-${Date.now().toString().slice(-4)}`;
    const createEmptyRes = await fetch(`${baseUrl}/api/organizations/${testOrgAId}/warehouses`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer INV_ADMIN_TOKEN' },
      body: JSON.stringify({
        code: emptyWhCode,
        name: 'Temporary Staging Hub',
        location: 'Dock 9, Test Site',
      }),
    });
    assert.strictEqual(createEmptyRes.status, 201);
    const emptyWhId = (await createEmptyRes.json()).warehouse.id;

    await assert.rejects(
      () =>
        upsertWarehouseWorkflow(testOrgAId, adminUserId, adminEmail, {
          code: emptyWhCode,
          name: 'Duplicate Code Staging',
          location: 'Dock 2, Test Site',
        }),
      (err: any) => err?.statusCode === 409 && err?.code === 'DUPLICATE_WAREHOUSE_CODE'
    );

    const archiveEmptyRes = await fetch(`${baseUrl}/api/organizations/${testOrgAId}/warehouses/${emptyWhId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer INV_ADMIN_TOKEN' },
      body: JSON.stringify({
        name: 'Temporary Staging Hub',
        location: 'Dock 9, Test Site',
        status: 'archived',
      }),
    });
    assert.strictEqual(archiveEmptyRes.status, 200);
    assert.strictEqual((await archiveEmptyRes.json()).warehouse.status, 'archived');

    // Inactive/archived warehouse blocked from receiving stock adjustments
    await assert.rejects(
      () =>
        adjustProductStockWorkflow(testOrgAId, adminUserId, adminEmail, createdProductId, {
          type: 'in',
          quantity: 5,
          warehouseId: emptyWhId,
          reason: 'Should fail on archived warehouse',
        }),
      (err: any) => err?.statusCode === 400 && err?.code === 'WAREHOUSE_INACTIVE'
    );
  });

  it('F-09, F-10, F-11, F-12: rejects invalid CSV rows atomically, unifies /records delegation, protects purchasePrice in getLowStockProducts, and supports release_reserve filter', async () => {
    // 1. parseProductsCsvText strictly rejects malformed/negative/decimal numbers instead of coercing to 0
    const badCsv = parseProductsCsvText('SKU,Name,Unit Price,Stock Quantity\nBAD-1,Bad Qty,19.99,2.5\n');
    assert.strictEqual(badCsv.rows.length, 0);
    assert.ok(badCsv.errors.some((e) => /whole integer/i.test(e)));

    const badPriceCsv = parseProductsCsvText('SKU,Name,Purchase Price,Unit Price\nBAD-2,Bad Price,abc,19.99\n');
    assert.strictEqual(badPriceCsv.rows.length, 0);
    assert.ok(badPriceCsv.errors.some((e) => /valid non-negative number/i.test(e)));

    // 2. Round-trip plain numeric prices from getProductsCsvData (no formatted currency strings)
    const sampleRoundTripProd: ProductRecord = {
      id: 1,
      organizationId: 1,
      sku: 'RT-100',
      name: 'Round Trip Item',
      category: 'Gen',
      purchasePrice: '12.50',
      unitPrice: '25.00',
      taxRate: '5.00',
      stockQuantity: 10,
      reservedQuantity: 0,
      reorderLevel: 2,
      isArchived: false,
      createdAt: '',
      updatedAt: '',
    };
    const csvData = getProductsCsvData([sampleRoundTripProd]);
    assert.strictEqual(csvData.rows[0][5], '12.50');
    assert.strictEqual(csvData.rows[0][6], '25.00');
    const exportedRawRes = parseProductsCsvText(buildProductsCsvContent([sampleRoundTripProd]));
    assert.ok(
      exportedRawRes.errors.some((e) => /reservedQuantity.*cannot be imported via CSV/i.test(e))
    );
    const importableCsv = [csvData.headers, ...csvData.rows]
      .map((row) => row.filter((_, idx) => idx !== 9).join(','))
      .join('\n');
    const roundTripParsed = parseProductsCsvText(importableCsv);
    assert.strictEqual(roundTripParsed.errors.length, 0);
    assert.strictEqual(roundTripParsed.rows[0].purchasePrice, '12.50');
    assert.strictEqual(roundTripParsed.rows[0].unitPrice, '25.00');

    // 3. Atomic batch CSV import rolls back row 1 when row 2 fails validation (decimal stockQuantity)
    const atomicSku = `ATOMIC-${Date.now()}`;
    const atomicRes = await fetch(`${baseUrl}/api/organizations/${testOrgAId}/products/import-csv`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer INV_ADMIN_TOKEN',
      },
      body: JSON.stringify({
        rows: [
          { sku: atomicSku, name: 'Atomic Valid Row', unitPrice: '15.00', stockQuantity: 5 },
          { sku: `${atomicSku}-BAD`, name: 'Invalid Decimal Stock', unitPrice: '25.00', stockQuantity: 2.5 },
        ],
      }),
    });
    assert.strictEqual(atomicRes.status, 400);
    assert.strictEqual((await atomicRes.json()).code, 'CSV_VALIDATION_FAILED');
    const leakedRows = await db
      .select()
      .from(products)
      .where(and(eq(products.organizationId, testOrgAId), eq(products.sku, atomicSku)));
    assert.strictEqual(leakedRows.length, 0, 'Row 1 must roll back when row 2 fails inside atomic batch');

    // 4. Unified /records endpoint delegates entityType='product' to upsertProductWorkflow (enforces duplicate SKU 409)
    const recDupRes = await fetch(`${baseUrl}/api/organizations/${testOrgAId}/records`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer INV_ADMIN_TOKEN',
      },
      body: JSON.stringify({
        entityType: 'product',
        moduleKey: 'products-inventory',
        payload: {
          name: 'Quick Duplicate SKU',
          sku: createdProductSku,
          purchasePrice: '10',
          unitPrice: '20',
          stockQuantity: 5,
        },
      }),
    });
    assert.strictEqual(recDupRes.status, 409);
    assert.strictEqual((await recDupRes.json()).code, 'DUPLICATE_PRODUCT_SKU');

    // Decimal stock on /records blocked cleanly by strict integer validation
    const recDecRes = await fetch(`${baseUrl}/api/organizations/${testOrgAId}/records`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer INV_ADMIN_TOKEN',
      },
      body: JSON.stringify({
        entityType: 'product',
        moduleKey: 'products-inventory',
        payload: {
          name: 'Quick Decimal Test',
          sku: `Q-DEC-${Date.now()}`,
          purchasePrice: '10',
          unitPrice: '20',
          stockQuantity: 3.7,
        },
      }),
    });
    assert.strictEqual(recDecRes.status, 400);

    // 5. F-11: getLowStockProducts excludes purchasePrice and evaluates availableStock = stockQuantity - reservedQuantity
    const lowStockTestSku = `LOW-RES-${Date.now()}`;
    const lowProd = await upsertProductWorkflow(testOrgAId, adminUserId, adminEmail, {
      sku: lowStockTestSku,
      name: 'Reserved Low Stock Alert Product',
      purchasePrice: '99.00',
      unitPrice: '199.00',
      stockQuantity: 20,
      reorderLevel: 10,
      warehouseId: warehouseAId,
    });

    // Reserve 14 units -> 20 - 14 = 6 available (<= 10 reorderLevel)
    await adjustProductStockWorkflow(testOrgAId, adminUserId, adminEmail, lowProd.id, {
      type: 'reserve',
      quantity: 14,
      warehouseId: warehouseAId,
      reason: 'Trigger reservation-based reorder threshold',
    });

    const lowStockResult = await getLowStockProducts(testOrgAId, {
      allowedModules: { 'products-inventory': true },
    });
    const lowMatch = lowStockResult.find((r) => r.sku === lowStockTestSku);
    assert.ok(lowMatch, 'Expected reservation-depleted product in getLowStockProducts');
    assert.strictEqual(lowMatch.availableStock, 6);
    assert.strictEqual('purchasePrice' in (lowMatch as Record<string, any>), false);

    // 6. F-12: filterAndSortTransactions filters 'release_reserve' cleanly
    const filterProducts: ProductRecord[] = [
      {
        id: 1,
        organizationId: 10,
        sku: 'SKU-RES',
        name: 'Reserved SKU',
        category: 'Gen',
        purchasePrice: '10.00',
        unitPrice: '20.00',
        taxRate: '0.00',
        stockQuantity: 10,
        reservedQuantity: 0,
        reorderLevel: 2,
        isArchived: false,
        createdAt: '',
        updatedAt: '',
      },
    ];
    const txFilterRes = filterAndSortTransactions(
      [
        {
          id: 901,
          organizationId: 10,
          productId: 1,
          type: 'reserve',
          quantity: 5,
          unitCost: '10.00',
          reason: 'Reserve',
          actorEmail: 'ops@nexora.test',
          createdAt: '2026-01-01T10:00:00Z',
        },
        {
          id: 902,
          organizationId: 10,
          productId: 1,
          type: 'release_reserve',
          quantity: 5,
          unitCost: '10.00',
          reason: 'Release',
          actorEmail: 'ops@nexora.test',
          createdAt: '2026-01-01T11:00:00Z',
        },
      ],
      filterProducts,
      [],
      { type: 'release_reserve' }
    );
    assert.strictEqual(txFilterRes.totalCount, 1);
    assert.strictEqual(txFilterRes.filtered[0].id, 902);
  });
});

describe('Phase UI-5B.4: Pure Fulfillment Logic, SSR UI Guardrails & Strict Validation', () => {
  const sampleProducts: ProductRecord[] = [
    {
      id: 1,
      organizationId: 50,
      sku: 'SKU-SPLIT',
      name: 'Precision Valve',
      category: 'Components',
      purchasePrice: '20.00',
      unitPrice: '50.00',
      taxRate: '18.00',
      stockQuantity: 12,
      reservedQuantity: 0,
      reorderLevel: 5,
      isArchived: false,
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 2,
      organizationId: 50,
      sku: 'SKU-RES',
      name: 'Reserved Controller',
      category: 'Electronics',
      purchasePrice: '40.00',
      unitPrice: '95.00',
      taxRate: '18.00',
      stockQuantity: 12,
      reservedQuantity: 5,
      reorderLevel: 3,
      isArchived: false,
      createdAt: '',
      updatedAt: '',
    },
  ];

  const sampleWarehouses: WarehouseRecord[] = [
    {
      id: 201,
      organizationId: 50,
      code: 'WH-NORTH',
      name: 'North Depot',
      location: 'Chicago',
      managerName: 'Nora',
      isDefault: true,
      status: 'active',
      createdAt: '',
    },
    {
      id: 202,
      organizationId: 50,
      code: 'WH-SOUTH',
      name: 'South Depot',
      location: 'Dallas',
      managerName: 'Sam',
      isDefault: false,
      status: 'active',
      createdAt: '',
    },
    {
      id: 203,
      organizationId: 50,
      code: 'WH-PAUSED',
      name: 'Paused Hub',
      location: 'Denver',
      managerName: 'Pat',
      isDefault: false,
      status: 'inactive',
      createdAt: '',
    },
    {
      id: 204,
      organizationId: 50,
      code: 'WH-CLOSED',
      name: 'Closed Hub',
      location: 'Reno',
      managerName: 'Cam',
      isDefault: false,
      status: 'archived',
      createdAt: '',
    },
  ];

  const sampleWhStock: WarehouseStockRecord[] = [
    { id: 1, organizationId: 50, warehouseId: 201, productId: 1, quantity: 6, reservedQuantity: 0, updatedAt: '' },
    { id: 2, organizationId: 50, warehouseId: 202, productId: 1, quantity: 6, reservedQuantity: 0, updatedAt: '' },
    { id: 3, organizationId: 50, warehouseId: 201, productId: 2, quantity: 12, reservedQuantity: 5, updatedAt: '' },
  ];

  it('evaluates single-warehouse fulfillment, reserved stock, duplicate line aggregation, and split-stock rejection', () => {
    // 1. Unselected warehouse fails closed
    const unselected = evaluateWarehouseOrderFulfillment(
      [{ productId: 1, productName: 'Precision Valve', quantity: 4 }],
      '',
      sampleWarehouses,
      sampleWhStock,
      sampleProducts,
      false
    );
    assert.strictEqual(unselected.hasCatalogProducts, true);
    assert.strictEqual(unselected.requiresWarehouseSelection, true);
    assert.strictEqual(unselected.eligible, false);
    assert.match(unselected.error || '', /Select an active fulfillment warehouse/i);

    // 2. Inactive warehouse rejected
    const inactive = evaluateWarehouseOrderFulfillment(
      [{ productId: 1, productName: 'Precision Valve', quantity: 4 }],
      '203',
      sampleWarehouses,
      sampleWhStock,
      sampleProducts,
      false
    );
    assert.strictEqual(inactive.eligible, false);
    assert.match(inactive.error || '', /inactive, archived, or unavailable/i);

    // 3. Split stock across warehouses (6 + 6 = 12) cannot satisfy qty=10 in single warehouse
    const split = evaluateWarehouseOrderFulfillment(
      [{ productId: 1, productName: 'Precision Valve', quantity: 10 }],
      '201',
      sampleWarehouses,
      sampleWhStock,
      sampleProducts,
      false
    );
    assert.strictEqual(split.eligible, false);
    assert.strictEqual(split.canAnySingleWarehouseFulfill, false);
    assert.match(split.error || '', /split multi-warehouse fulfillment is not supported/i);

    // 4. Duplicate product lines aggregate quantities and check warehouse available (12 - 5 reserved = 7)
    const dupExceed = evaluateWarehouseOrderFulfillment(
      [
        { productId: 2, productName: 'Reserved Controller', quantity: 4 },
        { productId: 2, productName: 'Reserved Controller', quantity: 4 },
      ],
      '201',
      sampleWarehouses,
      sampleWhStock,
      sampleProducts,
      false
    );
    assert.strictEqual(dupExceed.eligible, false);
    assert.strictEqual(dupExceed.lines[0].requestedQuantity, 8);
    assert.strictEqual(dupExceed.lines[0].warehouseAvailable, 7);

    // 5. Exact valid allocation passes
    const valid = evaluateWarehouseOrderFulfillment(
      [
        { productId: 1, productName: 'Precision Valve', quantity: 6 },
        { productId: 2, productName: 'Reserved Controller', quantity: 7 },
      ],
      '201',
      sampleWarehouses,
      sampleWhStock,
      sampleProducts,
      false
    );
    assert.strictEqual(valid.eligible, true);
    assert.strictEqual(valid.error, undefined);

    // 6. Custom/service-only orders do not require warehouse selection
    const customOnly = evaluateWarehouseOrderFulfillment(
      [{ productId: null, productName: 'Custom Onboarding', quantity: 1 }],
      '',
      sampleWarehouses,
      sampleWhStock,
      sampleProducts,
      false
    );
    assert.strictEqual(customOnly.hasCatalogProducts, false);
    assert.strictEqual(customOnly.eligible, true);
  });

  it('renders SalesOrdersModuleView builder/detail warehouse selectors and WarehouseFormModal inactive option', () => {
    const draftOrder = {
      id: 9001,
      organizationId: 50,
      orderNumber: 'SO-DRAFT-9001',
      customerName: 'Acme Buyer',
      status: 'draft',
      stockDeducted: false,
      subtotalAmount: '300.00',
      discountAmount: '0.00',
      taxAmount: '54.00',
      totalAmount: '354.00',
      orderDate: '2026-04-01',
      createdAt: '2026-04-01T10:00:00.000Z',
      statusHistory: '[]',
    };
    const confirmedOrder = {
      id: 9002,
      organizationId: 50,
      orderNumber: 'SO-CONF-9002',
      customerName: 'Beta Buyer',
      status: 'confirmed',
      stockDeducted: true,
      subtotalAmount: '250.00',
      discountAmount: '0.00',
      taxAmount: '45.00',
      totalAmount: '295.00',
      orderDate: '2026-04-02',
      createdAt: '2026-04-02T10:00:00.000Z',
      statusHistory: '[]',
    };

    const uiCtx: WorkspaceContextValue = {
      userProfile: { id: 1, uid: 'u1', email: 'owner@test.io', fullName: 'Owner', isSuperAdmin: false },
      activeOrg: { id: 50, name: 'Test Org', slug: 'test-org', currency: 'USD', allowNegativeStock: false, defaultTaxRate: '18' },
      organizations: [],
      effectiveRole: 'owner',
      actualRole: 'owner',
      bundle: {
        organization: { id: 50, name: 'Test Org', currency: 'USD' },
        customers: [],
        orders: [draftOrder, confirmedOrder],
        orderItems: [
          {
            id: 1,
            orderId: 9001,
            productId: 1,
            sku: 'SKU-SPLIT',
            productName: 'Precision Valve',
            quantity: 4,
            unitPrice: '50.00',
            discountAmount: '0.00',
            taxRate: '18.00',
            taxAmount: '36.00',
            lineTotal: '236.00',
          },
          {
            id: 2,
            orderId: 9002,
            productId: 1,
            sku: 'SKU-SPLIT',
            productName: 'Precision Valve',
            quantity: 5,
            unitPrice: '50.00',
            discountAmount: '0.00',
            taxRate: '18.00',
            taxAmount: '45.00',
            lineTotal: '295.00',
          },
        ],
        products: sampleProducts,
        warehouses: sampleWarehouses,
        warehouseStock: sampleWhStock,
        inventoryTransactions: [
          {
            id: 77,
            organizationId: 50,
            productId: 1,
            warehouseId: 201,
            type: 'out',
            quantity: 5,
            unitCost: '20.00',
            reason: 'Sales Order Confirmed',
            referenceType: 'sales_order',
            referenceId: '9002',
            actorEmail: 'owner@test.io',
            createdAt: '2026-04-02T10:00:00Z',
          },
        ],
        permissions: [],
      },
      loading: false,
      refreshBundle: async () => {},
      switchOrganization: async () => {},
      apiRequest: async () => ({}),
      updateOrgSettings: async () => {},
      setActiveModule: () => {},
      formatCurrency: (val: any) => `$${Number(val || 0).toFixed(2)}`,
    } as unknown as WorkspaceContextValue;

    // 1. Builder in confirmed state with unselected warehouse excludes inactive/archived warehouses and shows disabled submit
    const builderUnselectedHtml = renderToStaticMarkup(
      React.createElement(
        WorkspaceContext.Provider,
        { value: uiCtx },
        React.createElement(SalesOrdersModuleView, {
          initialBuilderOpen: true,
          initialOrderStatus: 'confirmed',
          initialLines: [
            {
              productId: '1',
              sku: 'SKU-SPLIT',
              productName: 'Precision Valve',
              quantity: 4,
              unitPrice: '50',
              discountAmount: '0',
              taxRate: '18',
            },
          ],
          initialSelectedWarehouseId: '',
        })
      )
    );
    assert.ok(builderUnselectedHtml.includes('-- Select Active Fulfillment Warehouse --'));
    assert.ok(builderUnselectedHtml.includes('North Depot (WH-NORTH)'));
    assert.ok(builderUnselectedHtml.includes('South Depot (WH-SOUTH)'));
    assert.strictEqual(builderUnselectedHtml.includes('Paused Hub (WH-PAUSED)'), false);
    assert.strictEqual(builderUnselectedHtml.includes('Closed Hub (WH-CLOSED)'), false);
    assert.ok(builderUnselectedHtml.includes('Single active warehouse per order'));
    assert.match(
      builderUnselectedHtml,
      /<button(?=[^>]*\sdisabled(?:=""|(?=\s|>)))[^>]*>Create Sales Order<\/button>/
    );

    // 2. Builder with valid active warehouse enables submit
    const builderSelectedHtml = renderToStaticMarkup(
      React.createElement(
        WorkspaceContext.Provider,
        { value: uiCtx },
        React.createElement(SalesOrdersModuleView, {
          initialBuilderOpen: true,
          initialOrderStatus: 'confirmed',
          initialLines: [
            {
              productId: '1',
              sku: 'SKU-SPLIT',
              productName: 'Precision Valve',
              quantity: 4,
              unitPrice: '50',
              discountAmount: '0',
              taxRate: '18',
            },
          ],
          initialSelectedWarehouseId: '201',
        })
      )
    );
    assert.strictEqual(
      /<button(?=[^>]*\sdisabled(?:=""|(?=\s|>)))[^>]*>Create Sales Order<\/button>/.test(
        builderSelectedHtml
      ),
      false
    );

    // 3. Builder in draft state shows unallocated notice and hides warehouse dropdown
    const draftBuilderHtml = renderToStaticMarkup(
      React.createElement(
        WorkspaceContext.Provider,
        { value: uiCtx },
        React.createElement(SalesOrdersModuleView, {
          initialBuilderOpen: true,
          initialOrderStatus: 'draft',
          initialLines: [
            {
              productId: '1',
              sku: 'SKU-SPLIT',
              productName: 'Precision Valve',
              quantity: 4,
              unitPrice: '50',
              discountAmount: '0',
              taxRate: '18',
            },
          ],
        })
      )
    );
    assert.ok(draftBuilderHtml.includes('Draft orders remain unallocated and do not deduct warehouse stock'));
    assert.strictEqual(draftBuilderHtml.includes('-- Select Active Fulfillment Warehouse --'), false);

    // 4. Order detail modal on unfulfilled draft requires warehouse & disables Mark confirmed until selected
    const detailDraftHtml = renderToStaticMarkup(
      React.createElement(
        WorkspaceContext.Provider,
        { value: uiCtx },
        React.createElement(SalesOrdersModuleView, {
          initialDetailOrderId: 9001,
        })
      )
    );
    assert.ok(detailDraftHtml.includes('Fulfillment Warehouse Required to Confirm'));
    assert.match(
      detailDraftHtml,
      /<button(?=[^>]*\sdisabled(?:=""|(?=\s|>)))[^>]*>Mark confirmed<\/button>/
    );

    // 5. Order detail modal on fulfilled order shows recorded fulfillment warehouse badge
    const detailFulfilledHtml = renderToStaticMarkup(
      React.createElement(
        WorkspaceContext.Provider,
        { value: uiCtx },
        React.createElement(SalesOrdersModuleView, {
          initialDetailOrderId: 9002,
        })
      )
    );
    assert.ok(detailFulfilledHtml.includes('Fulfilled from: North Depot (WH-NORTH)'));

    // 6. WarehouseFormModal includes 'inactive' option
    const whModalHtml = renderToStaticMarkup(
      React.createElement(WarehouseFormModal, {
        isOpen: true,
        onClose: () => {},
        onSave: async () => {},
      })
    );
    assert.ok(whModalHtml.includes('value="inactive"'));
    assert.ok(whModalHtml.includes('Inactive / Temporarily Paused'));
  });

  it('strictly rejects reservedQuantity CSV columns and blank/whitespace/boolean numeric inputs', () => {
    for (const col of ['Reserved Quantity', 'reserved_qty', 'Reserved']) {
      const res = parseProductsCsvText(`SKU,Name,${col}\nSKU-1,Item One,5\n`);
      assert.strictEqual(res.rows.length, 0);
      assert.ok(res.errors.some((e) => /reservedQuantity.*cannot be imported via CSV/i.test(e)));
    }

    for (const badVal of ['', '   ', false, true, null, undefined, {}]) {
      assert.throws(
        () => validatePositiveAmount(badVal, 'Amount', true),
        (err: any) => err?.statusCode === 400 && err?.code === 'INVALID_AMOUNT'
      );
    }
    assert.strictEqual(validatePositiveAmount('0', 'Amount', true), '0.00');
    assert.strictEqual(validatePositiveAmount(12.5, 'Amount', false), '12.50');
  });
});
