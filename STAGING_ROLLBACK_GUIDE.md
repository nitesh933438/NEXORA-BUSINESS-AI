# NEXORA BUSINESS AI — STAGING ROLLBACK GUIDE

**Workspace:** `/app/applet`  
**Scope:** Rollback procedures for staging deployments.

---

## 1. Rollback Protocol

1. **Compute / Application Rollback:**
   - In the hosting dashboard (Render / Cloud Run), navigate to deployments history and click **Rollback** to instantly revert to the previous stable container image commit.
2. **Database Schema Rollback:**
   - If a deployment included incompatible schema changes:
     1. Stop application write traffic.
     2. Restore the database from the pre-deployment snapshot (`pg_restore`).
     3. Revert code commit and redeploy previous stable version.
