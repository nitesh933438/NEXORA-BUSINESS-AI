# NEXORA BUSINESS AI — DATABASE MIGRATION GUIDE (PHASE PR-1)

**Workspace:** `/app/applet`  
**Mode:** STRICT READ-ONLY / CONTROLLED MIGRATION RECONCILIATION  
**Scope:** Standard operating procedure for Drizzle ORM PostgreSQL migrations.

---

## 1. Overview

Nexora Business AI uses Drizzle ORM (`drizzle-orm` / `drizzle-kit`) for type-safe database schema management and migration execution against PostgreSQL.

---

## 2. Migration Commands

- **Generate Migration (Schema Diff):**
  ```bash
  npm run db:generate
  ```
- **Apply Migrations (Staging/Production):**
  ```bash
  npm run db:migrate
  ```
- **Push Schema (Test/Disposable Environments):**
  ```bash
  npm run db:push:test
  ```

---

## 3. Migration Best Practices

1. **Additive Changes Only:** Always prefer adding nullable columns or new tables over altering or dropping existing columns/tables in production.
2. **Environment Isolation:** Never run `db:push` or `db:migrate` against a production database without an explicit, verified backup and rollback plan.
3. **Deterministic Ordering:** Migration timestamps (`drizzle/0000_...sql`) must remain strictly chronological.
