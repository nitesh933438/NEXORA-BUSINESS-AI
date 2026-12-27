# NEXORA BUSINESS AI — PRODUCTION DEPLOYMENT ARCHITECTURE

**Workspace:** `/app/applet`  
**Firebase Project ID:** `nexora-business-ai-28f3d`  
**Primary Database:** Neon PostgreSQL  
**Scope:** Production deployment topology for Cloudflare Pages (Frontend), Render (Backend API & Worker), Neon PostgreSQL (Database), and Firebase Authentication.

---

## 1. Recommended Hosting Topology

For commercial launch of Nexora Business AI (Vite React SPA frontend + Node.js Express backend + Neon PostgreSQL + Cloudflare R2 object storage + Firebase Authentication), the following split-hosting or unified cloud architecture is supported:

### A. Frontend Static Hosting: Cloudflare Pages
- **Platform:** Cloudflare Pages (global edge CDN).
- **Build Command:** `npm run build` (outputs static assets to `dist/`).
- **SPA Routing:** Configured via `public/_redirects` (`/* /index.html 200`).
- **Environment Variables:** Inject `VITE_API_BASE_URL` pointing to the Render backend service alongside all `VITE_FIREBASE_*` variables for project `nexora-business-ai-28f3d`.

### B. Backend API & Worker Compute: Render Web Service (or Google Cloud Run)
- **Platform:** Render Web Service (Node.js v22 LTS).
- **Build Command:** `npm install`
- **Start Command:** `npm start` (executes `tsx server.ts`).
- **Responsibilities:** Exposes `/api/*` REST endpoints, verifies Firebase ID tokens via Firebase Admin SDK (`FIREBASE_PROJECT_ID=nexora-business-ai-28f3d`), enforces PostgreSQL RBAC and tenant isolation, and executes scheduled automation/report ticks via `POST /api/internal/worker/tick`.

### C. Primary Relational Database: Neon PostgreSQL
- **Platform:** Neon Serverless PostgreSQL (`DB_SSL=true`).
- **Features:** Managed backups, point-in-time recovery (PITR), connection pooling, and multi-tenant relational isolation across 21 normalized tables.
- **Migration Protocol:** Verified and applied via `npm run db:verify-pre-migration` and `npm run db:migrate`.

### D. Object Storage: Cloudflare R2
- **Platform:** Cloudflare R2 (S3-compatible API with zero egress fees).
- **Integration:** Accessed via `@aws-sdk/client-s3` using scoped R2 API tokens.

### E. Authentication, FCM & Analytics: Firebase (`nexora-business-ai-28f3d`)
- **Authentication:** Email/Password and Google OAuth sign-in via Firebase Web SDK; backend bearer token verification via Firebase Admin SDK.
- **Cloud Messaging (Optional):** Non-blocking browser push notifications via Firebase Cloud Messaging when `VITE_FIREBASE_VAPID_KEY` and browser permissions are present, complementing PostgreSQL in-app notifications.
- **Analytics (Optional):** Google Analytics (`G-MGTTS0F2LG`) initialized only in supported browser environments when configured.

---

## 2. Environment Variables & Secret Management

Production secrets must be injected exclusively via platform environment settings (Cloudflare Pages Environment Variables & Render Environment Variables):

### Cloudflare Pages (Frontend Build-Time Variables)
- `VITE_API_BASE_URL`
- `VITE_FIREBASE_API_KEY`
- `VITE_FIREBASE_AUTH_DOMAIN` (`nexora-business-ai-28f3d.firebaseapp.com`)
- `VITE_FIREBASE_PROJECT_ID` (`nexora-business-ai-28f3d`)
- `VITE_FIREBASE_STORAGE_BUCKET` (`nexora-business-ai-28f3d.firebasestorage.app`)
- `VITE_FIREBASE_MESSAGING_SENDER_ID` (`1048338897260`)
- `VITE_FIREBASE_APP_ID` (`1:1048338897260:web:f1046eb27fb91656f57b49`)
- `VITE_FIREBASE_MEASUREMENT_ID` (`G-MGTTS0F2LG`)
- `VITE_FIREBASE_VAPID_KEY` (optional)

### Render Web Service (Backend Runtime Variables)
- `NODE_ENV=production`, `PORT`
- `DATABASE_URL`, `DB_SSL=true`
- `FIREBASE_PROJECT_ID=nexora-business-ai-28f3d`
- `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` (or `FIREBASE_SERVICE_ACCOUNT_JSON`)
- `WORKER_CRON_SECRET`
- `GEMINI_API_KEY`, `GEMINI_MODEL`
- `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`
- `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`
- `META_APP_SECRET`, `WHATSAPP_TOKEN_ENCRYPTION_KEY`
