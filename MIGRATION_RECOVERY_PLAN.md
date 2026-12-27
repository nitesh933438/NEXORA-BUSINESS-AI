# NEXORA BUSINESS AI — MIGRATION RECOVERY PLAN

**Workspace:** `/app/applet`  
**Scope:** Disaster recovery and rollback protocols for database migrations.

---

## 1. Pre-Migration Protocol
1. Take a full logical snapshot backup of the database (`pg_dump`).
2. Run migrations in a staging environment before applying to production.

---

## 2. Rollback Protocol
- In the event of a failed migration or schema corruption:
  1. Halt application write traffic.
  2. Restore from the pre-migration snapshot backup.
  3. Inspect migration logs and resolve conflicting constraints or column types.
  4. Retry migration in staging.
