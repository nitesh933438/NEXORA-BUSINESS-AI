import 'dotenv/config';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { and, eq, inArray } from 'drizzle-orm';
import { createApp } from '../server.ts';
import { setTokenVerifierForTesting } from '../src/middleware/auth.ts';
import { db } from '../src/db/index.ts';
import {
  auditLogs,
  customers,
  inventoryTransactions,
  orderItems,
  orders,
  organizations,
  organizationMemberships,
  products,
  rolesPermissions,
  storageFiles,
  users,
  warehouses,
  warehouseStock,
} from '../src/db/schema.ts';
import { setStorageAdapterForTesting, uploadOrganizationFile } from '../src/services/storage.ts';
import {
  importProductsCsvWorkflow,
  transferWarehouseStockWorkflow,
  upsertProductWorkflow,
  upsertWarehouseWorkflow,
} from '../src/db/phase3Workflows.ts';
import {
  createSalesOrderWorkflow,
  updateSalesOrderStatusWorkflow,
  upsertCustomerWorkflow,
} from '../src/db/workflows.ts';

describe('Phase UI-5B.4: F-02 Module-Scoped Storage Authorization Matrix', () => {
  let server: Server;
  let baseUrl: string;
  let orgAId: number;
  let orgBId: number;
  let ownerAId: number;
  let empAId: number;
  let superAdminEmpAId: number;
  let ownerBId: number;

  const ownerAUid = `st-own-a-${Date.now()}`;
  const ownerAEmail = `st-own-a-${Date.now()}@nexora.test`;
  const empAUid = `st-emp-a-${Date.now()}`;
  const empAEmail = `st-emp-a-${Date.now()}@nexora.test`;
  const saEmpAUid = `st-sa-emp-${Date.now()}`;
  const saEmpAEmail = `st-sa-emp-${Date.now()}@nexora.test`;
  const ownerBUid = `st-own-b-${Date.now()}`;
  const ownerBEmail = `st-own-b-${Date.now()}@nexora.test`;

  let productFileId: number;
  let crmFileId: number;
  let legacyUnclassifiedFileId: number;
  let deletableProductFileId: number;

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
      if (token === 'ST_OWNER_A') return { uid: ownerAUid, email: ownerAEmail, email_verified: true } as any;
      if (token === 'ST_EMP_A') return { uid: empAUid, email: empAEmail, email_verified: true } as any;
      if (token === 'ST_SA_EMP_A') return { uid: saEmpAUid, email: saEmpAEmail, email_verified: true } as any;
      if (token === 'ST_OWNER_B') return { uid: ownerBUid, email: ownerBEmail, email_verified: true } as any;
      throw new Error('Invalid test token');
    });

    setStorageAdapterForTesting({
      putObject: async () => {},
      getSignedDownloadUrl: async ({ objectKey }) => `https://mock-r2.local/${objectKey}`,
      deleteObject: async () => {},
    });

    const [oA] = await db.insert(organizations).values({ name: 'Storage Auth Org A', slug: `st-a-${Date.now()}` }).returning();
    const [oB] = await db.insert(organizations).values({ name: 'Storage Auth Org B', slug: `st-b-${Date.now()}` }).returning();
    orgAId = oA.id;
    orgBId = oB.id;

    const [uOwnA] = await db.insert(users).values({ uid: ownerAUid, email: ownerAEmail, fullName: 'Owner A' }).returning();
    const [uEmpA] = await db.insert(users).values({ uid: empAUid, email: empAEmail, fullName: 'Emp A' }).returning();
    const [uSaEmpA] = await db.insert(users).values({ uid: saEmpAUid, email: saEmpAEmail, fullName: 'SA Emp A', isSuperAdmin: true }).returning();
    const [uOwnB] = await db.insert(users).values({ uid: ownerBUid, email: ownerBEmail, fullName: 'Owner B', isSuperAdmin: true }).returning();
    ownerAId = uOwnA.id;
    empAId = uEmpA.id;
    superAdminEmpAId = uSaEmpA.id;
    ownerBId = uOwnB.id;

    await db.insert(organizationMemberships).values([
      { organizationId: orgAId, userId: ownerAId, role: 'owner' },
      { organizationId: orgAId, userId: empAId, role: 'employee' },
      { organizationId: orgAId, userId: superAdminEmpAId, role: 'employee' },
      { organizationId: orgBId, userId: ownerBId, role: 'owner' },
    ]);

    // Seed employee permissions: overview:view=true, products-inventory:view=false, crm:view=false initially
    await db.insert(rolesPermissions).values([
      { organizationId: orgAId, role: 'employee', moduleKey: 'overview', canView: true, canCreate: false, canEdit: false, canDelete: false },
      { organizationId: orgAId, role: 'employee', moduleKey: 'products-inventory', canView: false, canCreate: false, canEdit: false, canDelete: false },
      { organizationId: orgAId, role: 'employee', moduleKey: 'crm', canView: false, canCreate: false, canEdit: false, canDelete: false },
    ]);

    const pngBuf = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const prodFile = await uploadOrganizationFile({
      organizationId: orgAId,
      userId: ownerAId,
      buffer: pngBuf,
      originalFilename: 'prod.png',
      mimeType: 'image/png',
      moduleKey: 'products-inventory',
    });
    productFileId = prodFile.id;

    const crmFile = await uploadOrganizationFile({
      organizationId: orgAId,
      userId: ownerAId,
      buffer: pngBuf,
      originalFilename: 'crm.png',
      mimeType: 'image/png',
      moduleKey: 'crm',
    });
    crmFileId = crmFile.id;

    const delFile = await uploadOrganizationFile({
      organizationId: orgAId,
      userId: ownerAId,
      buffer: pngBuf,
      originalFilename: 'delete-me.png',
      mimeType: 'image/png',
      moduleKey: 'products-inventory',
    });
    deletableProductFileId = delFile.id;

    // Insert unclassified legacy file directly into storage_files without mod_ prefix or entity reference
    const [legacyRow] = await db
      .insert(storageFiles)
      .values({
        organizationId: orgAId,
        uploadedByUserId: ownerAId,
        storageProvider: 'cloudflare-r2',
        bucket: 'nexora-production-storage',
        objectKey: `org_${orgAId}/legacy-unclassified-key.png`,
        originalFilename: 'legacy-unclassified-key.png',
        mimeType: 'image/png',
        fileSize: 64,
        checksum: 'abc123',
      })
      .returning();
    legacyUnclassifiedFileId = legacyRow.id;
  });

  after(async () => {
    setStorageAdapterForTesting(null);
    setTokenVerifierForTesting(null);
    try {
      await db.delete(auditLogs).where(inArray(auditLogs.organizationId, [orgAId, orgBId]));
      await db.delete(products).where(inArray(products.organizationId, [orgAId, orgBId]));
      await db.delete(storageFiles).where(inArray(storageFiles.organizationId, [orgAId, orgBId]));
      await db.delete(rolesPermissions).where(inArray(rolesPermissions.organizationId, [orgAId, orgBId]));
      await db.delete(organizationMemberships).where(inArray(organizationMemberships.organizationId, [orgAId, orgBId]));
      await db.delete(organizations).where(inArray(organizations.id, [orgAId, orgBId]));
      await db.delete(users).where(inArray(users.id, [ownerAId, empAId, superAdminEmpAId, ownerBId]));
    } catch {
      // ignore teardown errors
    }
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('denies overview:view-only employee from downloading or listing product files, and allows only with products-inventory:view', async () => {
    // 1. Default employee with overview:view=true, products-inventory:view=false -> 403 on download
    const denyDl = await fetch(`${baseUrl}/api/organizations/${orgAId}/storage/download/${productFileId}`, {
      headers: { Authorization: 'Bearer ST_EMP_A' },
    });
    assert.strictEqual(denyDl.status, 403);

    // 2. Default employee with overview:view=true, no module views -> 403 on /storage/files
    const denyList = await fetch(`${baseUrl}/api/organizations/${orgAId}/storage/files`, {
      headers: { Authorization: 'Bearer ST_EMP_A' },
    });
    assert.strictEqual(denyList.status, 403);

    // 3. Grant products-inventory:view=true -> employee can list ONLY product files & download product file
    await db
      .update(rolesPermissions)
      .set({ canView: true })
      .where(and(eq(rolesPermissions.organizationId, orgAId), eq(rolesPermissions.role, 'employee'), eq(rolesPermissions.moduleKey, 'products-inventory')));
    try {
      const okList = await fetch(`${baseUrl}/api/organizations/${orgAId}/storage/files`, {
        headers: { Authorization: 'Bearer ST_EMP_A' },
      });
      assert.strictEqual(okList.status, 200);
      const files = (await okList.json()).files as any[];
      assert.ok(files.some((f) => f.id === productFileId));
      assert.strictEqual(files.some((f) => f.id === crmFileId), false);
      assert.strictEqual(files.some((f) => f.id === legacyUnclassifiedFileId), false);

      const okDl = await fetch(`${baseUrl}/api/organizations/${orgAId}/storage/download/${productFileId}`, {
        headers: { Authorization: 'Bearer ST_EMP_A' },
      });
      assert.strictEqual(okDl.status, 200);
      assert.ok((await okDl.json()).signedUrl.includes('mod_products-inventory/'));
    } finally {
      await db
        .update(rolesPermissions)
        .set({ canView: false })
        .where(and(eq(rolesPermissions.organizationId, orgAId), eq(rolesPermissions.role, 'employee'), eq(rolesPermissions.moduleKey, 'products-inventory')));
    }
  });

  it('scopes crm-only employee to crm files and enforces upload/module/cross-tenant/unclassified/super-admin/delete rules', async () => {
    const pngBase64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]).toString('base64');

    // 4. Employee with crm view/create=true and products-inventory:view=false
    await db
      .update(rolesPermissions)
      .set({ canView: true, canCreate: true })
      .where(and(eq(rolesPermissions.organizationId, orgAId), eq(rolesPermissions.role, 'employee'), eq(rolesPermissions.moduleKey, 'crm')));

    try {
      const crmUp = await fetch(`${baseUrl}/api/organizations/${orgAId}/storage/upload?module=crm`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ST_EMP_A' },
        body: JSON.stringify({ filename: 'emp-crm.png', mimeType: 'image/png', base64Data: pngBase64 }),
      });
      assert.strictEqual(crmUp.status, 201);
      const uploadedCrmId = (await crmUp.json()).file.id;

      const crmDl = await fetch(`${baseUrl}/api/organizations/${orgAId}/storage/download/${uploadedCrmId}`, {
        headers: { Authorization: 'Bearer ST_EMP_A' },
      });
      assert.strictEqual(crmDl.status, 200);

      const crmList = await fetch(`${baseUrl}/api/organizations/${orgAId}/storage/files`, {
        headers: { Authorization: 'Bearer ST_EMP_A' },
      });
      assert.strictEqual(crmList.status, 200);
      const listFiles = (await crmList.json()).files as any[];
      assert.ok(listFiles.length >= 2);
      assert.ok(listFiles.every((f) => f.moduleKey === 'crm'));
      assert.strictEqual(listFiles.some((f) => f.id === productFileId), false);

      // Denied downloading or deleting product file
      const denyProdDl = await fetch(`${baseUrl}/api/organizations/${orgAId}/storage/download/${productFileId}`, {
        headers: { Authorization: 'Bearer ST_EMP_A' },
      });
      assert.strictEqual(denyProdDl.status, 403);

      const denyProdDel = await fetch(`${baseUrl}/api/organizations/${orgAId}/storage/files/${productFileId}`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer ST_EMP_A' },
      });
      assert.strictEqual(denyProdDel.status, 403);
    } finally {
      await db
        .update(rolesPermissions)
        .set({ canView: false, canCreate: false })
        .where(and(eq(rolesPermissions.organizationId, orgAId), eq(rolesPermissions.role, 'employee'), eq(rolesPermissions.moduleKey, 'crm')));
    }

    // 5. Same-org employee lacking products-inventory create/edit denied upload, and ?module=overview fails closed even for owner
    const denyProdUp = await fetch(`${baseUrl}/api/organizations/${orgAId}/storage/upload?module=products-inventory`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ST_EMP_A' },
      body: JSON.stringify({ filename: 'x.png', mimeType: 'image/png', base64Data: pngBase64 }),
    });
    assert.strictEqual(denyProdUp.status, 403);

    const ownerOverviewUp = await fetch(`${baseUrl}/api/organizations/${orgAId}/storage/upload?module=overview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ST_OWNER_A' },
      body: JSON.stringify({ filename: 'x.png', mimeType: 'image/png', base64Data: pngBase64 }),
    });
    assert.strictEqual(ownerOverviewUp.status, 400);
    assert.strictEqual((await ownerOverviewUp.json()).code, 'INVALID_STORAGE_MODULE');

    // 6. Cross-tenant OrgB SuperAdmin owner denied OrgA list/download/delete (403)
    const crossList = await fetch(`${baseUrl}/api/organizations/${orgAId}/storage/files`, {
      headers: { Authorization: 'Bearer ST_OWNER_B' },
    });
    assert.strictEqual(crossList.status, 403);
    const crossDl = await fetch(`${baseUrl}/api/organizations/${orgAId}/storage/download/${productFileId}`, {
      headers: { Authorization: 'Bearer ST_OWNER_B' },
    });
    assert.strictEqual(crossDl.status, 403);
    const crossDel = await fetch(`${baseUrl}/api/organizations/${orgAId}/storage/files/${productFileId}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer ST_OWNER_B' },
    });
    assert.strictEqual(crossDel.status, 403);

    // 7. Unclassified legacy file excluded from /storage/files & fails closed 403 STORAGE_FILE_UNCLASSIFIED even for Owner
    const ownerList = await fetch(`${baseUrl}/api/organizations/${orgAId}/storage/files`, {
      headers: { Authorization: 'Bearer ST_OWNER_A' },
    });
    assert.strictEqual(ownerList.status, 200);
    const ownerFiles = (await ownerList.json()).files as any[];
    assert.strictEqual(ownerFiles.some((f) => f.id === legacyUnclassifiedFileId), false);
    assert.ok(ownerFiles.some((f) => f.id === productFileId));

    const ownerLegacyDl = await fetch(`${baseUrl}/api/organizations/${orgAId}/storage/download/${legacyUnclassifiedFileId}`, {
      headers: { Authorization: 'Bearer ST_OWNER_A' },
    });
    assert.strictEqual(ownerLegacyDl.status, 403);
    assert.strictEqual((await ownerLegacyDl.json()).code, 'STORAGE_FILE_UNCLASSIFIED');

    // 8. Owner can download classified OrgA file (200); active-org SuperAdmin employee lacking module permission gets 403
    const ownerDl = await fetch(`${baseUrl}/api/organizations/${orgAId}/storage/download/${productFileId}`, {
      headers: { Authorization: 'Bearer ST_OWNER_A' },
    });
    assert.strictEqual(ownerDl.status, 200);

    const saEmpDenied = await fetch(`${baseUrl}/api/organizations/${orgAId}/storage/download/${productFileId}`, {
      headers: { Authorization: 'Bearer ST_SA_EMP_A' },
    });
    assert.strictEqual(saEmpDenied.status, 403);

    // 9. Authorized owner soft-deletes file (200), subsequent download returns 404 FILE_NOT_FOUND
    const delOk = await fetch(`${baseUrl}/api/organizations/${orgAId}/storage/files/${deletableProductFileId}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer ST_OWNER_A' },
    });
    assert.strictEqual(delOk.status, 200);

    const postDelDl = await fetch(`${baseUrl}/api/organizations/${orgAId}/storage/download/${deletableProductFileId}`, {
      headers: { Authorization: 'Bearer ST_OWNER_A' },
    });
    assert.strictEqual(postDelDl.status, 404);
  });
});

describe('Phase UI-5B.4: F-04 Sales Order Warehouse Fulfillment, Atomicity & Minor Gaps', () => {
  let server: Server;
  let baseUrl: string;
  let orgAId: number;
  let orgBId: number;
  let ownerAId: number;
  let ownerBId: number;
  let whAlphaId: number;
  let whBetaId: number;
  let whInactiveId: number;
  let whArchivedId: number;
  let whOrgBId: number;
  let customerAId: number;
  let prodMainId: number;
  let prodArchivedId: number;

  const ownerAUid = `so-own-a-${Date.now()}`;
  const ownerAEmail = `so-own-a-${Date.now()}@nexora.test`;
  const ownerBUid = `so-own-b-${Date.now()}`;
  const ownerBEmail = `so-own-b-${Date.now()}@nexora.test`;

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
      if (token === 'SO_OWNER_A') return { uid: ownerAUid, email: ownerAEmail, email_verified: true } as any;
      if (token === 'SO_OWNER_B') return { uid: ownerBUid, email: ownerBEmail, email_verified: true } as any;
      throw new Error('Invalid test token');
    });

    const [oA] = await db.insert(organizations).values({ name: 'SO Fulfillment Org A', slug: `so-a-${Date.now()}`, allowNegativeStock: false }).returning();
    const [oB] = await db.insert(organizations).values({ name: 'SO Fulfillment Org B', slug: `so-b-${Date.now()}`, allowNegativeStock: false }).returning();
    orgAId = oA.id;
    orgBId = oB.id;

    const [uA] = await db.insert(users).values({ uid: ownerAUid, email: ownerAEmail, fullName: 'SO Owner A' }).returning();
    const [uB] = await db.insert(users).values({ uid: ownerBUid, email: ownerBEmail, fullName: 'SO Owner B' }).returning();
    ownerAId = uA.id;
    ownerBId = uB.id;

    await db.insert(organizationMemberships).values([
      { organizationId: orgAId, userId: ownerAId, role: 'owner' },
      { organizationId: orgBId, userId: ownerBId, role: 'owner' },
    ]);

    const [wA] = await db.insert(warehouses).values({ organizationId: orgAId, code: `WHA-${Date.now().toString().slice(-4)}`, name: 'Alpha', location: 'Loc A', isDefault: true, status: 'active' }).returning();
    const [wB] = await db.insert(warehouses).values({ organizationId: orgAId, code: `WHB-${Date.now().toString().slice(-4)}`, name: 'Beta', location: 'Loc B', isDefault: false, status: 'active' }).returning();
    const [wIn] = await db.insert(warehouses).values({ organizationId: orgAId, code: `WHI-${Date.now().toString().slice(-4)}`, name: 'Inactive', location: 'Loc I', isDefault: false, status: 'inactive' }).returning();
    const [wAr] = await db.insert(warehouses).values({ organizationId: orgAId, code: `WHX-${Date.now().toString().slice(-4)}`, name: 'Archived', location: 'Loc X', isDefault: false, status: 'archived' }).returning();
    const [wOrgB] = await db.insert(warehouses).values({ organizationId: orgBId, code: `WHOB-${Date.now().toString().slice(-4)}`, name: 'OrgB Hub', location: 'Loc B', isDefault: true, status: 'active' }).returning();
    whAlphaId = wA.id;
    whBetaId = wB.id;
    whInactiveId = wIn.id;
    whArchivedId = wAr.id;
    whOrgBId = wOrgB.id;

    const cust = await upsertCustomerWorkflow(orgAId, ownerAId, ownerAEmail, {
      name: 'SO Matrix Customer',
      email: 'so-matrix@nexora.test',
    });
    customerAId = cust.id;

    // Seed prodMain with 16 in Alpha (5 reserved -> 11 available) and 10 in Beta (0 reserved -> 10 available), total 26
    const pMain = await upsertProductWorkflow(orgAId, ownerAId, ownerAEmail, {
      sku: `SO-MAIN-${Date.now()}`,
      name: 'Precision Sensor Matrix',
      purchasePrice: '30.00',
      unitPrice: '80.00',
      stockQuantity: 26,
      warehouseId: whAlphaId,
    });
    prodMainId = pMain.id;
    // Set Alpha=16, Beta=10 and reserve 5 in Alpha
    await db
      .update(warehouseStock)
      .set({ quantity: 16, reservedQuantity: 5 })
      .where(and(eq(warehouseStock.organizationId, orgAId), eq(warehouseStock.warehouseId, whAlphaId), eq(warehouseStock.productId, prodMainId)));
    await db
      .update(products)
      .set({ reservedQuantity: 5 })
      .where(eq(products.id, prodMainId));
    await db.insert(warehouseStock).values({
      organizationId: orgAId,
      warehouseId: whBetaId,
      productId: prodMainId,
      quantity: 10,
      reservedQuantity: 0,
    });

    const pArch = await upsertProductWorkflow(orgAId, ownerAId, ownerAEmail, {
      sku: `SO-ARCH-${Date.now()}`,
      name: 'Archived Rollback Sensor',
      purchasePrice: '10.00',
      unitPrice: '20.00',
      stockQuantity: 20,
      warehouseId: whBetaId,
    });
    prodArchivedId = pArch.id;
    await db.update(products).set({ isArchived: true }).where(eq(products.id, prodArchivedId));
  });

  after(async () => {
    setTokenVerifierForTesting(null);
    try {
      await db.delete(auditLogs).where(inArray(auditLogs.organizationId, [orgAId, orgBId]));
      await db.delete(inventoryTransactions).where(inArray(inventoryTransactions.organizationId, [orgAId, orgBId]));
      await db.delete(orderItems).where(inArray(orderItems.organizationId, [orgAId, orgBId]));
      await db.delete(orders).where(inArray(orders.organizationId, [orgAId, orgBId]));
      await db.delete(customers).where(inArray(customers.organizationId, [orgAId, orgBId]));
      await db.delete(warehouseStock).where(inArray(warehouseStock.organizationId, [orgAId, orgBId]));
      await db.delete(warehouses).where(inArray(warehouses.organizationId, [orgAId, orgBId]));
      await db.delete(products).where(inArray(products.organizationId, [orgAId, orgBId]));
      await db.delete(rolesPermissions).where(inArray(rolesPermissions.organizationId, [orgAId, orgBId]));
      await db.delete(organizationMemberships).where(inArray(organizationMemberships.organizationId, [orgAId, orgBId]));
      await db.delete(organizations).where(inArray(organizations.id, [orgAId, orgBId]));
      await db.delete(users).where(inArray(users.id, [ownerAId, ownerBId]));
    } catch {
      // ignore teardown errors
    }
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('supports draft unallocated orders, enforces active single-warehouse confirmation, blocks inactive/archived/cross-tenant/split stock, and cancels fail-closed', async () => {
    // 1. Draft order without warehouse succeeds without stock deduction
    const draftRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer SO_OWNER_A' },
      body: JSON.stringify({
        customerId: customerAId,
        customerName: 'SO Matrix Customer',
        status: 'draft',
        items: [{ productId: prodMainId, productName: 'Precision Sensor Matrix', quantity: 4, unitPrice: 80 }],
      }),
    });
    assert.strictEqual(draftRes.status, 201);
    const draftOrderId = (await draftRes.json()).order.id;
    const [draftCheck] = await db.select().from(orders).where(eq(orders.id, draftOrderId));
    assert.strictEqual(draftCheck.stockDeducted, false);

    // 2. Confirming draft WITHOUT warehouse rejected (400 WAREHOUSE_REQUIRED_FOR_FULFILLMENT)
    const noWhConfirm = await fetch(`${baseUrl}/api/organizations/${orgAId}/orders/${draftOrderId}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer SO_OWNER_A' },
      body: JSON.stringify({ status: 'confirmed' }),
    });
    assert.strictEqual(noWhConfirm.status, 400);
    assert.strictEqual((await noWhConfirm.json()).code, 'WAREHOUSE_REQUIRED_FOR_FULFILLMENT');

    // 3. Inactive, archived, and cross-tenant warehouses rejected cleanly
    await assert.rejects(
      () => updateSalesOrderStatusWorkflow(orgAId, ownerAId, ownerAEmail, draftOrderId, 'confirmed', undefined, whInactiveId),
      (err: any) => err?.statusCode === 400 && err?.code === 'WAREHOUSE_INACTIVE'
    );
    await assert.rejects(
      () => updateSalesOrderStatusWorkflow(orgAId, ownerAId, ownerAEmail, draftOrderId, 'confirmed', undefined, whArchivedId),
      (err: any) => err?.statusCode === 400 && err?.code === 'WAREHOUSE_INACTIVE'
    );
    await assert.rejects(
      () => updateSalesOrderStatusWorkflow(orgAId, ownerAId, ownerAEmail, draftOrderId, 'confirmed', undefined, whOrgBId),
      (err: any) => err?.statusCode === 403 && err?.code === 'CROSS_TENANT_REFERENCE'
    );

    // 4. Confirming draft with explicit active warehouse Beta succeeds & debits exact global + Beta stock
    const confirmBetaRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/orders/${draftOrderId}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer SO_OWNER_A' },
      body: JSON.stringify({ status: 'confirmed', warehouseId: whBetaId }),
    });
    assert.strictEqual(confirmBetaRes.status, 200);
    const [prodAfterBeta] = await db.select().from(products).where(eq(products.id, prodMainId));
    const [betaAfterSale] = await db.select().from(warehouseStock).where(and(eq(warehouseStock.organizationId, orgAId), eq(warehouseStock.warehouseId, whBetaId), eq(warehouseStock.productId, prodMainId)));
    const [alphaAfterSale] = await db.select().from(warehouseStock).where(and(eq(warehouseStock.organizationId, orgAId), eq(warehouseStock.warehouseId, whAlphaId), eq(warehouseStock.productId, prodMainId)));
    assert.strictEqual(prodAfterBeta.stockQuantity, 22); // 26 - 4
    assert.strictEqual(betaAfterSale.quantity, 6); // 10 - 4
    assert.strictEqual(alphaAfterSale.quantity, 16); // unchanged

    const [saleTx] = await db
      .select()
      .from(inventoryTransactions)
      .where(and(eq(inventoryTransactions.organizationId, orgAId), eq(inventoryTransactions.referenceType, 'sales_order'), eq(inventoryTransactions.referenceId, String(draftOrderId)), eq(inventoryTransactions.type, 'out')));
    assert.strictEqual(saleTx.warehouseId, whBetaId);

    // 5. Cancelling restores exact original Beta stock EVEN if client supplies spoofed warehouseId=whAlphaId, then duplicate cancel fails 409
    const cancelSpoofRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/orders/${draftOrderId}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer SO_OWNER_A' },
      body: JSON.stringify({ status: 'cancelled', warehouseId: whAlphaId }),
    });
    assert.strictEqual(cancelSpoofRes.status, 200);

    const [prodAfterCancel] = await db.select().from(products).where(eq(products.id, prodMainId));
    const [betaAfterCancel] = await db.select().from(warehouseStock).where(and(eq(warehouseStock.organizationId, orgAId), eq(warehouseStock.warehouseId, whBetaId), eq(warehouseStock.productId, prodMainId)));
    const [alphaAfterCancel] = await db.select().from(warehouseStock).where(and(eq(warehouseStock.organizationId, orgAId), eq(warehouseStock.warehouseId, whAlphaId), eq(warehouseStock.productId, prodMainId)));
    assert.strictEqual(prodAfterCancel.stockQuantity, 26);
    assert.strictEqual(betaAfterCancel.quantity, 10);
    assert.strictEqual(alphaAfterCancel.quantity, 16);

    await assert.rejects(
      () => updateSalesOrderStatusWorkflow(orgAId, ownerAId, ownerAEmail, draftOrderId, 'cancelled'),
      (err: any) => err?.statusCode === 409 && err?.code === 'DUPLICATE_STATUS_OPERATION'
    );

    // 6. Split stock (16-5=11 avail in Alpha, 10 avail in Beta -> 11 cannot be fulfilled from Beta) & duplicate lines fail closed
    await assert.rejects(
      () =>
        createSalesOrderWorkflow(orgAId, ownerAId, ownerAEmail, {
          customerId: customerAId,
          customerName: 'SO Matrix Customer',
          warehouseId: whBetaId,
          status: 'confirmed',
          items: [
            { productId: prodMainId, productName: 'Precision Sensor Matrix', quantity: 6, unitPrice: 80 },
            { productId: prodMainId, productName: 'Precision Sensor Matrix', quantity: 5, unitPrice: 80 }, // 11 > 10 in Beta
          ],
        }),
      (err: any) => err?.statusCode === 400 && err?.code === 'INSUFFICIENT_WAREHOUSE_STOCK'
    );

    // Insufficient available due to Alpha's 5 reserved units (16 - 5 = 11 available; requesting 12 fails!)
    await assert.rejects(
      () =>
        createSalesOrderWorkflow(orgAId, ownerAId, ownerAEmail, {
          customerId: customerAId,
          customerName: 'SO Matrix Customer',
          warehouseId: whAlphaId,
          status: 'confirmed',
          items: [{ productId: prodMainId, productName: 'Precision Sensor Matrix', quantity: 12, unitPrice: 80 }],
        }),
      (err: any) => err?.statusCode === 400 && err?.code === 'INSUFFICIENT_WAREHOUSE_STOCK'
    );

    // 7. Atomicity rollback check: multi-line draft order with line 2 archived fails cleanly with zero stock deduction on line 1
    const multiDraft = await createSalesOrderWorkflow(orgAId, ownerAId, ownerAEmail, {
      customerId: customerAId,
      customerName: 'Atomic Rollback Buyer',
      status: 'draft',
      items: [
        { productId: prodMainId, productName: 'Precision Sensor Matrix', quantity: 3, unitPrice: 80 },
        { productId: prodArchivedId, productName: 'Archived Rollback Sensor', quantity: 1, unitPrice: 20 },
      ],
    });
    await assert.rejects(
      () => updateSalesOrderStatusWorkflow(orgAId, ownerAId, ownerAEmail, multiDraft.id, 'confirmed', undefined, whBetaId),
      (err: any) => err?.statusCode === 400 && err?.code === 'PRODUCT_ARCHIVED'
    );
    const [betaUnchanged] = await db.select().from(warehouseStock).where(and(eq(warehouseStock.organizationId, orgAId), eq(warehouseStock.warehouseId, whBetaId), eq(warehouseStock.productId, prodMainId)));
    const [prodMainUnchanged] = await db.select().from(products).where(eq(products.id, prodMainId));
    const leakedRollTxs = await db
      .select()
      .from(inventoryTransactions)
      .where(and(eq(inventoryTransactions.organizationId, orgAId), eq(inventoryTransactions.referenceType, 'sales_order'), eq(inventoryTransactions.referenceId, String(multiDraft.id))));
    assert.strictEqual(betaUnchanged.quantity, 10);
    assert.strictEqual(prodMainUnchanged.stockQuantity, 26);
    assert.strictEqual(leakedRollTxs.length, 0);

    // 8. Cancellation fails closed with 409 AMBIGUOUS_WAREHOUSE_PROVENANCE if fulfillment ledger warehouse provenance is missing/null
    const provOrder = await createSalesOrderWorkflow(orgAId, ownerAId, ownerAEmail, {
      customerId: customerAId,
      customerName: 'Provenance Guard Buyer',
      warehouseId: whBetaId,
      status: 'confirmed',
      items: [{ productId: prodMainId, productName: 'Precision Sensor Matrix', quantity: 2, unitPrice: 80 }],
    });
    await db
      .update(inventoryTransactions)
      .set({ warehouseId: null })
      .where(and(eq(inventoryTransactions.organizationId, orgAId), eq(inventoryTransactions.referenceType, 'sales_order'), eq(inventoryTransactions.referenceId, String(provOrder.id)), eq(inventoryTransactions.type, 'out')));
    await assert.rejects(
      () => updateSalesOrderStatusWorkflow(orgAId, ownerAId, ownerAEmail, provOrder.id, 'cancelled'),
      (err: any) => err?.statusCode === 409 && err?.code === 'AMBIGUOUS_WAREHOUSE_PROVENANCE'
    );
    const [betaAfterAmbig] = await db.select().from(warehouseStock).where(and(eq(warehouseStock.organizationId, orgAId), eq(warehouseStock.warehouseId, whBetaId), eq(warehouseStock.productId, prodMainId)));
    assert.strictEqual(betaAfterAmbig.quantity, 8); // no stock restored on 409
  });

  it('enforces Section 7 minor gaps: reservedQuantity create rejection, strict taxRate/amounts, and 512KB JSON CSV import limit', async () => {
    // 1. reservedQuantity rejected on create when malformed or non-zero
    for (const badReserved of ['', '   ', false, null, 1, 'abc']) {
      await assert.rejects(
        () =>
          upsertProductWorkflow(orgAId, ownerAId, ownerAEmail, {
            sku: `RES-BAD-${Date.now()}-${Math.random()}`,
            name: 'Reserved Tamper Test',
            purchasePrice: '10',
            unitPrice: '20',
            reservedQuantity: badReserved,
          }),
        (err: any) => err?.statusCode === 400 && err?.code === 'PROTECTED_FIELD_MODIFICATION'
      );
    }

    // 2. importProductsCsvWorkflow rejects reservedQuantity / taxRate booleans/whitespace
    await assert.rejects(
      () =>
        importProductsCsvWorkflow(orgAId, ownerAId, ownerAEmail, [
          { sku: 'CSV-RES-1', name: 'Bad Res', unitPrice: '10', reservedQuantity: 5 },
        ]),
      (err: any) => err?.statusCode === 400 && err?.code === 'CSV_VALIDATION_FAILED'
    );
    await assert.rejects(
      () =>
        importProductsCsvWorkflow(orgAId, ownerAId, ownerAEmail, [
          { sku: 'CSV-TAX-1', name: 'Bad Tax', unitPrice: '10', taxRate: '   ' },
        ]),
      (err: any) => err?.statusCode === 400 && err?.code === 'CSV_VALIDATION_FAILED'
    );

    // 3. upsertProductWorkflow rejects blank/whitespace/boolean taxRate and amounts
    for (const badTax of ['', '   ', false, true]) {
      await assert.rejects(
        () =>
          upsertProductWorkflow(orgAId, ownerAId, ownerAEmail, {
            sku: `TAX-BAD-${Date.now()}-${Math.random()}`,
            name: 'Bad Tax Product',
            purchasePrice: '10',
            unitPrice: '20',
            taxRate: badTax,
          }),
        (err: any) => err?.statusCode === 400 && err?.code === 'INVALID_TAX_RATE'
      );
    }

    // 4. POST /products/import-csv rejects JSON { rows } exceeding MAX_CSV_BYTES (512 KB) with 413 CSV_PAYLOAD_TOO_LARGE
    const hugeRowName = 'X'.repeat(4000);
    const oversizedRows = Array.from({ length: 140 }, (_, idx) => ({
      sku: `BIG-${idx}-${Date.now()}`,
      name: hugeRowName,
      unitPrice: '25.00',
    }));
    const bigRes = await fetch(`${baseUrl}/api/organizations/${orgAId}/products/import-csv`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer SO_OWNER_A' },
      body: JSON.stringify({ rows: oversizedRows }),
    });
    assert.strictEqual(bigRes.status, 413);
    assert.strictEqual((await bigRes.json()).code, 'CSV_PAYLOAD_TOO_LARGE');
  });

  it('enforces controlled remediation: sales order state transitions, warehouse default boolean validation, and reserved stock transfer protection', async () => {
    const testOrd = await createSalesOrderWorkflow(orgAId, ownerAId, ownerAEmail, {
      customerId: customerAId,
      customerName: 'State Machine Buyer',
      status: 'draft',
      items: [{ productId: prodMainId, productName: 'Precision Sensor Matrix', quantity: 1, unitPrice: 80 }],
    });
    // A draft order may only move to confirmed or cancelled; rejected transitions must not mutate it.
    await assert.rejects(
      () => updateSalesOrderStatusWorkflow(orgAId, ownerAId, ownerAEmail, testOrd.id, 'processing'),
      (err: any) => err?.statusCode === 400 && err?.code === 'INVALID_STATUS_TRANSITION'
    );
    const [stillDraft] = await db.select().from(orders).where(eq(orders.id, testOrd.id));
    assert.strictEqual(stillDraft.status, 'draft');

    await updateSalesOrderStatusWorkflow(orgAId, ownerAId, ownerAEmail, testOrd.id, 'confirmed', undefined, whBetaId);
    await updateSalesOrderStatusWorkflow(orgAId, ownerAId, ownerAEmail, testOrd.id, 'processing');
    await updateSalesOrderStatusWorkflow(orgAId, ownerAId, ownerAEmail, testOrd.id, 'completed');
    for (const forbiddenStatus of ['draft', 'confirmed', 'processing', 'cancelled']) {
      await assert.rejects(
        () => updateSalesOrderStatusWorkflow(orgAId, ownerAId, ownerAEmail, testOrd.id, forbiddenStatus),
        (err: any) => err?.statusCode === 400 && err?.code === 'INVALID_STATUS_TRANSITION'
      );
    }

    const cancelledOrder = await createSalesOrderWorkflow(orgAId, ownerAId, ownerAEmail, {
      customerId: customerAId,
      customerName: 'Cancelled State Buyer',
      status: 'draft',
      items: [{ productId: prodMainId, productName: 'Precision Sensor Matrix', quantity: 1, unitPrice: 80 }],
    });
    await updateSalesOrderStatusWorkflow(orgAId, ownerAId, ownerAEmail, cancelledOrder.id, 'cancelled');
    for (const forbiddenStatus of ['draft', 'confirmed', 'processing', 'completed']) {
      await assert.rejects(
        () => updateSalesOrderStatusWorkflow(orgAId, ownerAId, ownerAEmail, cancelledOrder.id, forbiddenStatus),
        (err: any) => err?.statusCode === 400 && err?.code === 'INVALID_STATUS_TRANSITION'
      );
    }

    for (const badDefault of ['true', 'false', 1, 0, null]) {
      await assert.rejects(
        () => upsertWarehouseWorkflow(orgAId, ownerAId, ownerAEmail, {
          code: `WH-BOOL-${Date.now()}-${Math.random()}`,
          name: 'Boolean Test Wh',
          location: 'Test Location',
          isDefault: badDefault as any,
        }),
        (err: any) => err?.statusCode === 400 && err?.code === 'INVALID_BOOLEAN'
      );
    }

    // Explicit booleans are accepted, and omitting isDefault on update preserves the existing default.
    const [defaultBeforeUpdate] = await db.select().from(warehouses).where(eq(warehouses.id, whAlphaId));
    assert.strictEqual(defaultBeforeUpdate.isDefault, true);
    await upsertWarehouseWorkflow(orgAId, ownerAId, ownerAEmail, {
      code: defaultBeforeUpdate.code,
      name: defaultBeforeUpdate.name,
      location: defaultBeforeUpdate.location,
    }, whAlphaId);
    const [defaultAfterOmittedUpdate] = await db.select().from(warehouses).where(eq(warehouses.id, whAlphaId));
    assert.strictEqual(defaultAfterOmittedUpdate.isDefault, true);

    const explicitFalse = await upsertWarehouseWorkflow(orgAId, ownerAId, ownerAEmail, {
      code: `WH-BOOL-FALSE-${Date.now()}`,
      name: 'Explicit False Wh',
      location: 'Test Location',
      isDefault: false,
    });
    assert.strictEqual(explicitFalse.isDefault, false);

    await db.update(organizations).set({ allowNegativeStock: true }).where(eq(organizations.id, orgAId));
    await db.insert(warehouseStock).values({
      organizationId: orgAId,
      warehouseId: whBetaId,
      productId: prodMainId,
      quantity: 10,
      reservedQuantity: 4,
    }).onConflictDoUpdate({
      target: [warehouseStock.organizationId, warehouseStock.warehouseId, warehouseStock.productId],
      set: { quantity: 10, reservedQuantity: 4 },
    });

    const destWh = await upsertWarehouseWorkflow(orgAId, ownerAId, ownerAEmail, {
      code: `WH-DEST-${Date.now()}`,
      name: 'Destination Warehouse',
      location: 'Dock 2',
      isDefault: false,
    });

    await assert.rejects(
      () => transferWarehouseStockWorkflow(orgAId, ownerAId, ownerAEmail, {
        productId: prodMainId,
        fromWarehouseId: whBetaId,
        toWarehouseId: destWh.id,
        quantity: 8,
        reason: 'Attempt to consume reserved units',
      }),
      (err: any) => err?.statusCode === 400 && err?.code === 'INSUFFICIENT_WAREHOUSE_STOCK'
    );

    // Exactly the unreserved quantity is transferable even while reservations exist.
    await transferWarehouseStockWorkflow(orgAId, ownerAId, ownerAEmail, {
      productId: prodMainId,
      fromWarehouseId: whBetaId,
      toWarehouseId: destWh.id,
      quantity: 6,
      reason: 'Transfer available unreserved units',
    });
    let [sourceAfterAvailableTransfer] = await db.select().from(warehouseStock).where(and(
      eq(warehouseStock.organizationId, orgAId),
      eq(warehouseStock.warehouseId, whBetaId),
      eq(warehouseStock.productId, prodMainId)
    ));
    let [destAfterAvailableTransfer] = await db.select().from(warehouseStock).where(and(
      eq(warehouseStock.organizationId, orgAId),
      eq(warehouseStock.warehouseId, destWh.id),
      eq(warehouseStock.productId, prodMainId)
    ));
    assert.strictEqual(sourceAfterAvailableTransfer.quantity, 4);
    assert.strictEqual(sourceAfterAvailableTransfer.reservedQuantity, 4);
    assert.strictEqual(destAfterAvailableTransfer.quantity, 6);

    // Negative stock remains allowed only when no source units are reserved.
    await db.update(warehouseStock)
      .set({ quantity: 4, reservedQuantity: 0 })
      .where(eq(warehouseStock.id, sourceAfterAvailableTransfer.id));
    await transferWarehouseStockWorkflow(orgAId, ownerAId, ownerAEmail, {
      productId: prodMainId,
      fromWarehouseId: whBetaId,
      toWarehouseId: destWh.id,
      quantity: 6,
      reason: 'Negative-stock transfer with zero reservations',
    });
    [sourceAfterAvailableTransfer] = await db.select().from(warehouseStock).where(and(
      eq(warehouseStock.organizationId, orgAId),
      eq(warehouseStock.warehouseId, whBetaId),
      eq(warehouseStock.productId, prodMainId)
    ));
    [destAfterAvailableTransfer] = await db.select().from(warehouseStock).where(and(
      eq(warehouseStock.organizationId, orgAId),
      eq(warehouseStock.warehouseId, destWh.id),
      eq(warehouseStock.productId, prodMainId)
    ));
    assert.strictEqual(sourceAfterAvailableTransfer.quantity, -2);
    assert.strictEqual(sourceAfterAvailableTransfer.reservedQuantity, 0);
    assert.strictEqual(destAfterAvailableTransfer.quantity, 12);
  });
});
