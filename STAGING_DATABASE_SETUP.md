# NEXORA BUSINESS AI — STAGING DATABASE SETUP

**Workspace:** `/app/applet`  
**Scope:** Provisioning and configuring an isolated disposable PostgreSQL database for staging validation.

---

## 1. Prerequisites
- PostgreSQL v15+ server instance.
- Dedicated staging database name, user, and password.

---

## 2. Setup Steps
1. Configure environment variables in `.env`:
   ```env
   DATABASE_URL=postgresql://user:password@host:5432/staging_db?sslmode=require
   ```
2. Execute schema migration:
   ```bash
   npm run db:migrate
   ```
3. Verify table creation and integrity checks.
