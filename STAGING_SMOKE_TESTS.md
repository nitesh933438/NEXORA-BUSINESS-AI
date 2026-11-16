# NEXORA BUSINESS AI — STAGING SMOKE TESTS PROTOCOL

**Workspace:** `/app/applet`  
**Status:** READY (Pending live staging URL availability)

---

## 1. Staging Smoke Test Suite

1. **Liveness & Readiness Probes:**
   - GET `https://<staging-url>/healthz` → Expect HTTP 200, status `'ok'`.
   - GET `https://<staging-url>/readyz` → Expect HTTP 200, status `'healthy'`, database pool check OK.
2. **Frontend Asset Rendering:**
   - Verify page loads with zero console errors.
3. **Authentication & Tenant Onboarding:**
   - Test Firebase OAuth login flow.
   - Verify automatic user creation in Neon PostgreSQL and organization membership loading.
4. **Core Module Validation:**
   - Create CRM lead, convert to customer, create sales order, and issue invoice.
5. **Security Isolation:**
   - Verify unauthenticated requests receive HTTP 401.
   - Verify cross-tenant access attempts receive HTTP 403.
