# Nexora Business AI — Release Changelog

All notable changes to Nexora Business AI leading up to Release Candidate 1 (v1.0.0) are documented in this file.

## [1.0.0-rc.1] — 2026-11-14

### Phase 2F: Production Security, Deployment Readiness & Operational Reliability
- Added Express security header middleware (`Strict-Transport-Security`, `X-Content-Type-Options`, `X-Frame-Options`, `X-XSS-Protection`, `Referrer-Policy`).
- Added automated test #18 for security header verification.
- Verified 60/60 passing automated tests.

### Phase 2E: Performance, Scalability & Caching
- Bound in-memory rate limiter buckets (`MAX_BUCKETS = 5000`) with periodic expired bucket pruning.
- Optimized workspace bundle queries and database limits.

### Phase 2D: API Reliability & Frontend Integration
- Verified and hardened API integration across Projects, Tasks, WhatsApp, Marketing, Email Templates, and AI Assistant.

### Phase 2C: SaaS Plans, Subscription Lifecycle & Billing
- Implemented canonical Free, Starter, Professional, and Enterprise plans with idempotent seeding (`ON CONFLICT (key) DO NOTHING`).
- Automated trial expiration, 7-day past-due grace period, and payment webhook verification.

### Phase 2B: Database & Transaction Hardening
- Implemented robust transaction executors across workflows (`sendSystemNotificationWorkflow`, `updateSalesOrderStatusWorkflow`, `recordInvoicePaymentWorkflow`).
- Ensured automatic rollbacks and notification deduplication.

### Phase 2C & 2A: Security, Entitlements & Tenancy
- Implemented server-side Firebase token validation and strict tenant isolation (`verifyTenantAccess`).
- Enforced role-based access control (RBAC) derived from PostgreSQL records.
