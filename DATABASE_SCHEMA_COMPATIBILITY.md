# NEXORA BUSINESS AI — DATABASE SCHEMA COMPATIBILITY

**Workspace:** `/app/applet`  
**Scope:** Schema verification for core tables (`storage_files`, `orders.warehouseId`, `organizations`, `users`, `invoices`, `payments`).

---

## 1. Core Schema Entities & Relationships

- **Organizations & Users:** Multi-tenant architecture bound by `organizationMemberships`.
- **Storage Files (`storage_files`):** Tenant-scoped file metadata tracking storage path, module, MIME type, and cryptographic hashes.
- **Sales Orders (`salesOrders.warehouseId`):** Links orders directly to specific fulfillment warehouses.
- **Finance & Invoicing:** Authoritative payment ledger tracking invoice settlements, partial payments, and tax calculations.

---

## 2. Compatibility Guarantees
- All foreign key relationships enforce `ON DELETE CASCADE` or `ON DELETE RESTRICT` as dictated by audit compliance and tenant isolation.
- Schema definitions in `src/db/schema.ts` align 1:1 with Drizzle migration history.
