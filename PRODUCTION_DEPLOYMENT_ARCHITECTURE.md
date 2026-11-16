# NEXORA BUSINESS AI — PRODUCTION DEPLOYMENT ARCHITECTURE

**Workspace:** `/app/applet`  
**Audit Mode:** STRICT READ-ONLY  
**Scope:** Recommended production deployment topology for initial commercial launch.

---

## 1. Recommended Hosting Topology

For initial commercial launch of Nexora Business AI (Node.js Express backend + Vite SPA frontend + PostgreSQL + S3 object storage), the following managed cloud architecture is recommended:

### A. Frontend & Backend Compute: Render / Railway / Google Cloud Run
- **Platform:** Google Cloud Run or Render Web Service.
- **Runtime:** Node.js v22 container (`npm start` running `tsx server.ts`).
- **Configuration:** Serves static frontend build files via Express middleware while exposing REST API endpoints on port 3000.
- **Scaling:** Auto-scales from 0 to N container instances based on traffic concurrency.

### B. Relational Database: Neon / Supabase / Google Cloud SQL (PostgreSQL)
- **Platform:** Neon (Serverless PostgreSQL) or Supabase.
- **Features:** Managed backups, point-in-time recovery (PITR), connection pooling (PgBouncer), and auto-scaling compute.
- **Migration Protocol:** Executed during deployment via `npm run db:migrate`.

### C. Object Storage: Cloudflare R2 / AWS S3
- **Platform:** Cloudflare R2 (zero egress fees) or AWS S3.
- **Integration:** Accessed via `@aws-sdk/client-s3` using IAM credentials stored in secure environment variables.

### D. Authentication & AI: Firebase & Google Cloud
- **Platform:** Firebase Authentication (Google Cloud project) + Google GenAI SDK.

---

## 2. Environment Variables & Secret Management

Production secrets must be injected exclusively via secure platform environment variables (Render/Cloud Run Secret Manager):
- `PORT`
- `DATABASE_URL`
- `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`
- `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`
- `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `R2_ENDPOINT`
- `GEMINI_API_KEY`
- `WHATSAPP_API_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`
