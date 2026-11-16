# NEXORA BUSINESS AI — STAGING ENVIRONMENT VARIABLES INVENTORY

**Workspace:** `/app/applet`  
**Scope:** Inventory of required environment variable names and descriptions (NO secret values).

---

## 1. Environment Variable Inventory

| Variable Name | Description | Required / Optional |
| :--- | :--- | :--- |
| `PORT` | Express server port (default 3000) | Optional (defaults to 3000) |
| `NODE_ENV` | Set to `production` or `staging` | Required |
| `DATABASE_URL` | PostgreSQL connection string with SSL | Required |
| `DB_SSL` | Set to `true` for managed PostgreSQL SSL | Required |
| `FIREBASE_PROJECT_ID` | Firebase project identifier | Required |
| `FIREBASE_CLIENT_EMAIL` | Firebase Admin SDK service account email | Required |
| `FIREBASE_PRIVATE_KEY` | Firebase Admin SDK private key | Required |
| `RAZORPAY_KEY_ID` | Razorpay gateway merchant key ID | Required (Sandbox/Staging) |
| `RAZORPAY_KEY_SECRET` | Razorpay gateway merchant secret | Required (Sandbox/Staging) |
| `RAZORPAY_WEBHOOK_SECRET` | Razorpay webhook cryptographic secret | Required (Sandbox/Staging) |
| `R2_ACCESS_KEY_ID` | Cloudflare R2 / AWS S3 access key ID | Required |
| `R2_SECRET_ACCESS_KEY` | Cloudflare R2 / AWS S3 secret access key | Required |
| `R2_BUCKET_NAME` | Object storage bucket name | Required |
| `R2_ENDPOINT` | Object storage custom endpoint URL | Required |
| `GEMINI_API_KEY` | Google GenAI API key for AI assistant | Required |
| `WHATSAPP_API_TOKEN` | WhatsApp Cloud API token | Optional (Staging) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | SMTP email relay credentials | Optional (Staging) |
