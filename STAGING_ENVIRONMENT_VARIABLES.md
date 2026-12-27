# NEXORA BUSINESS AI — STAGING & PRODUCTION ENVIRONMENT VARIABLES INVENTORY

**Workspace:** `/app/applet`  
**Firebase Project ID:** `nexora-business-ai-28f3d`  
**Primary Database:** Neon PostgreSQL  
**Scope:** Inventory of required and optional environment variable names and descriptions (NO secret values).

---

## 1. Frontend Environment Variables (Cloudflare Pages / Vite Build)

| Variable Name | Description | Required / Optional |
| :--- | :--- | :--- |
| `VITE_API_BASE_URL` | Backend API base URL on Render (e.g. `https://nexora-business-ai-api.onrender.com`) | Required for split hosting |
| `VITE_FIREBASE_API_KEY` | Firebase Web App API key for `nexora-business-ai-28f3d` | Required |
| `VITE_FIREBASE_AUTH_DOMAIN` | `nexora-business-ai-28f3d.firebaseapp.com` | Required |
| `VITE_FIREBASE_PROJECT_ID` | `nexora-business-ai-28f3d` | Required |
| `VITE_FIREBASE_STORAGE_BUCKET` | `nexora-business-ai-28f3d.firebasestorage.app` | Required |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | `1048338897260` | Required |
| `VITE_FIREBASE_APP_ID` | `1:1048338897260:web:f1046eb27fb91656f57b49` | Required |
| `VITE_FIREBASE_MEASUREMENT_ID` | `G-MGTTS0F2LG` (Google Analytics 4 measurement ID) | Optional |
| `VITE_FIREBASE_VAPID_KEY` | Firebase Cloud Messaging (FCM) Web Push public VAPID key | Optional |

---

## 2. Backend Environment Variables (Render Web Service / Node.js Server)

| Variable Name | Description | Required / Optional |
| :--- | :--- | :--- |
| `PORT` | Express server port (default 3000) | Optional (defaults to 3000) |
| `NODE_ENV` | Set to `production` or `staging` | Required |
| `DATABASE_URL` | Neon PostgreSQL connection string with SSL | Required |
| `DB_SSL` | Set to `true` for managed PostgreSQL SSL (Neon) | Required |
| `FIREBASE_PROJECT_ID` | `nexora-business-ai-28f3d` — verified by Firebase Admin SDK | Required |
| `FIREBASE_CLIENT_EMAIL` | Firebase Admin service account `client_email` | Optional (for privileged Admin SDK calls) |
| `FIREBASE_PRIVATE_KEY` | Firebase Admin service account `private_key` (escaped `\n` supported) | Optional (for privileged Admin SDK calls) |
| `FIREBASE_SERVICE_ACCOUNT_JSON` | Full Firebase Admin service account JSON string | Optional alternative to discrete key vars |
| `GOOGLE_APPLICATION_CREDENTIALS` | Local-only path to a Firebase Admin service-account JSON file | Optional (local only) |
| `WORKER_CRON_SECRET` | Shared 32+ byte secret authorizing `POST /api/internal/worker/tick` | Required for scheduled jobs |
| `GEMINI_API_KEY` | Google GenAI API key for AI assistant | Required |
| `GEMINI_MODEL` | Gemini model identifier (defaults to `gemini-3.8-flash`) | Optional |
| `RAZORPAY_KEY_ID` | Razorpay gateway merchant key ID | Required (Sandbox/Staging) |
| `RAZORPAY_KEY_SECRET` | Razorpay gateway merchant secret | Required (Sandbox/Staging) |
| `RAZORPAY_WEBHOOK_SECRET` | Razorpay webhook cryptographic secret | Required (Sandbox/Staging) |
| `R2_ACCOUNT_ID` | Cloudflare account ID used to derive the S3-compatible R2 endpoint | Required for file workflows |
| `R2_ACCESS_KEY_ID` | Cloudflare R2 S3 access key ID | Required for file workflows |
| `R2_SECRET_ACCESS_KEY` | Cloudflare R2 S3 secret access key | Required for file workflows |
| `R2_BUCKET_NAME` | Dedicated environment-specific object storage bucket name | Required for file workflows |
| `R2_SIGNED_URL_EXPIRES_SECONDS` | Signed download URL lifetime (60–900 seconds; default 900) | Optional |
| `META_APP_SECRET` | Meta app secret for WhatsApp webhook signature validation | Optional (Staging) |
| `WHATSAPP_TOKEN_ENCRYPTION_KEY` | 64-hex-character (32-byte) AES-256-GCM key for WhatsApp tokens | Optional (Staging) |
