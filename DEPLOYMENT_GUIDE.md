# Nexora Business AI — Production Deployment Guide

**Target Runtime:** Node.js >=24.12.0  
**Framework:** Express + Vite (SPA frontend on Cloudflare Pages or served from Node.js Express server on Render)  
**Primary Business Database:** Neon PostgreSQL (Drizzle ORM)  
**Authentication Provider:** Firebase Authentication (`nexora-business-ai-28f3d`)  

---

## 1. System Requirements
- **Node.js:** v24.12.0 or higher
- **Database:** Neon PostgreSQL 16+ (or compatible managed PostgreSQL with SSL enabled)
- **Authentication:** Firebase Project `nexora-business-ai-28f3d` (Email/Password & Google Sign-In)
- **Memory:** Minimum 1GB RAM recommended for production container instances.

---

## 2. Build & Start Commands
- **Install Dependencies:** `npm ci`
- **Type Check:** `npm run check`
- **Run Tests:** `npm test`
- **Build Frontend Application:** `npm run build` (outputs static bundle to `dist/`)
- **Start Production Backend Server:** `npm start` (executes `tsx server.ts`)
- For split hosting, configure the Cloudflare Pages Production build variable `VITE_API_BASE_URL=https://nexora-business-ai-api.onrender.com` before running the Vite production build.

---

## 3. Cloudflare Pages Environment Variables (Frontend Build)
Configure the following variables in **Cloudflare Pages > Settings > Environment variables** (Production & Preview) prior to triggering the Vite build:

| Variable Name | Required | Value / Placeholder | Description |
|---|---|---|---|
| `VITE_API_BASE_URL` | Yes | `https://nexora-business-ai-api.onrender.com` | Render backend API origin |
| `VITE_FIREBASE_API_KEY` | Yes | `<YOUR_FIREBASE_WEB_API_KEY>` | Firebase Web API key from Firebase Console > Project Settings |
| `VITE_FIREBASE_AUTH_DOMAIN` | Yes | `nexora-business-ai-28f3d.firebaseapp.com` | Firebase Authentication domain |
| `VITE_FIREBASE_PROJECT_ID` | Yes | `nexora-business-ai-28f3d` | Firebase project ID |
| `VITE_FIREBASE_STORAGE_BUCKET` | Yes | `nexora-business-ai-28f3d.firebasestorage.app` | Firebase Storage bucket |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Yes | `1048338897260` | Firebase Cloud Messaging sender ID |
| `VITE_FIREBASE_APP_ID` | Yes | `1:1048338897260:web:f1046eb27fb91656f57b49` | Firebase Web App ID |
| `VITE_FIREBASE_MEASUREMENT_ID` | No | `G-MGTTS0F2LG` | Google Analytics measurement ID (optional) |
| `VITE_FIREBASE_VAPID_KEY` | No | `<YOUR_FCM_WEB_PUSH_VAPID_KEY>` | Optional FCM Web Push public certificate key |

---

## 4. Render Environment Variables (Backend API & Worker)
The following environment variables must be securely configured in **Render > Web Service > Environment** (never hardcoded and never committed to version control):

| Variable Name | Required | Description |
|---|---|---|
| `NODE_ENV` | Yes | Set to `production` |
| `PORT` | No | Server port (defaults to `3000` or Render's injected port) |
| `DATABASE_URL` | Yes | Neon PostgreSQL connection string (`postgresql://user:pass@ep-xyz.region.aws.neon.tech/neondb?sslmode=require`) |
| `DB_SSL` | Yes | Set to `"true"` for Neon PostgreSQL TLS/SSL connections |
| `FIREBASE_PROJECT_ID` | Yes | Set to `nexora-business-ai-28f3d` for Firebase Admin ID token verification |
| `FIREBASE_CLIENT_EMAIL` | Optional* | Service account `client_email` for Firebase Admin SDK (or use `FIREBASE_SERVICE_ACCOUNT_JSON`) |
| `FIREBASE_PRIVATE_KEY` | Optional* | Service account `private_key` (PEM format; `\n` escaped newlines supported) |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | Optional* | Alternative single-line JSON string containing the Firebase Admin service account credentials |
| `GEMINI_API_KEY` | Yes | Google Gemini API key for server-side AI Business Assistant |
| `GEMINI_MODEL` | No | Defaults to `gemini-3.8-flash` |
| `WORKER_CRON_SECRET` | Yes | 32+ byte random bearer secret authorizing `POST /api/internal/worker/tick` |
| `R2_ACCOUNT_ID` | No | Cloudflare Account ID for R2 object storage |
| `R2_ACCESS_KEY_ID` | No | Cloudflare R2 S3 access key ID |
| `R2_SECRET_ACCESS_KEY` | No | Cloudflare R2 S3 secret access key |
| `R2_BUCKET_NAME` | No | Dedicated Cloudflare R2 bucket name |
| `META_APP_SECRET` | No | Secret signature verification key for Meta/WhatsApp webhooks |
| `WHATSAPP_TOKEN_ENCRYPTION_KEY` | No | 32-byte (64 hex chars) key for encrypting stored WhatsApp integration tokens |
| `RAZORPAY_KEY_ID` | No | Razorpay merchant key ID |
| `RAZORPAY_KEY_SECRET` | No | Razorpay merchant key secret |
| `RAZORPAY_WEBHOOK_SECRET` | No | Webhook signature verification secret for payment processing |

*\*Note on Firebase Admin credentials:* Standard `verifyIdToken(token)` verifies JWT signatures against Google's public x509 keys using `FIREBASE_PROJECT_ID=nexora-business-ai-28f3d` without requiring a private key. Supplying `FIREBASE_CLIENT_EMAIL` + `FIREBASE_PRIVATE_KEY` (or `FIREBASE_SERVICE_ACCOUNT_JSON`) enables privileged Admin SDK operations such as token revocation checks or user management.

---

## 5. Firebase Console Configuration Checklist (`nexora-business-ai-28f3d`)
Before testing sign-in on production or staging domains, verify the following in the [Firebase Console](https://console.firebase.google.com/project/nexora-business-ai-28f3d):
1. **Authentication > Sign-in method:**
   - Enable **Email/Password** provider.
   - Enable **Google** provider and configure a support email.
2. **Authentication > Settings > Authorized domains:**
   - Add your Cloudflare Pages domain (e.g., `<your-project>.pages.dev` and any custom domain).
   - Add your Render backend domain if serving the SPA directly from Render.
   - Add your development preview domain if testing inside a cloud preview container.
3. **Project Settings > General > Your apps (Web app `1:1048338897260:web:f1046eb27fb91656f57b49`):**
   - Copy the `apiKey` value and set it as `VITE_FIREBASE_API_KEY` in `.env` (local) and Cloudflare Pages / Render environment variables.

---

## 6. Reverse Proxy & Security Headers
- **TLS Termination:** Deploy behind a trusted reverse proxy or load balancer (Cloudflare / Render) terminating TLS.
- **Trust Proxy:** The Express app is configured with `app.set('trust proxy', 1)` to accurately read client IP addresses behind secure load balancers.
- **Security Headers:** The application automatically injects HSTS, `nosniff`, `SAMEORIGIN`, `Referrer-Policy`, and disables legacy XSS filters for modern browser safety.

---

## 7. Health Probes & Graceful Shutdown
- **Liveness Probe:** `GET /healthz` — Returns status 200 with uptime and timestamp.
- **Readiness Probe:** `GET /readyz` — Queries PostgreSQL database health and returns status 200 if healthy, or 503 if database connectivity fails.
- **Graceful Shutdown:** The Node.js server handles `SIGTERM` and `SIGINT` signals by closing active PostgreSQL pools and draining HTTP connections gracefully before exiting.
