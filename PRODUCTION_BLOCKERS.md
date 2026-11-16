# NEXORA BUSINESS AI — PRODUCTION BLOCKERS & PREREQUISITES

**Workspace:** `/app/applet`  
**Audit Mode:** STRICT READ-ONLY  
**Scope:** Actionable blockers and verification prerequisites required prior to live commercial traffic.

---

## 1. Identified Production Blockers

1. **Live Cloud Credentials Provisioning:**
   - *Status:* Sandbox/mock keys currently configured in development.
   - *Action Required:* Provision production Razorpay merchant keys, Cloudflare R2 bucket credentials, WhatsApp Cloud API access tokens, and SMTP relay credentials in the secure production environment.
2. **Managed Database Backup & Recovery Verification:**
   - *Status:* Drizzle schema and migrations are verified, but automated Point-In-Time Recovery (PITR) and restore drills must be verified on the managed PostgreSQL instance (Neon / Supabase / Cloud SQL).
3. **End-to-End Staging Smoke Test:**
   - *Status:* Unit and integration tests pass successfully (196 tests / 27 suites).
   - *Action Required:* Execute an end-to-end smoke test on a live staging deployment (Cloud Run + Neon) with a test organization account.

---

## 2. Recommended Remediation Order
1. Deploy container to a staging environment (Render or Cloud Run) connected to a staging Neon PostgreSQL instance.
2. Execute database migrations (`npm run db:migrate`).
3. Verify Firebase Auth login flow and tenant onboarding.
4. Perform staging smoke test across primary modules (CRM, Inventory, Finance, Billing).
5. Provision production environment variables and go live.
