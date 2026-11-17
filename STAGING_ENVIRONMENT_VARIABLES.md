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
| `GOOGLE_APPLICATION_CREDENTIALS` | Local-only path to a Firebase Admin service-account JSON file; use Application Default Credentials / Workload Identity on Cloud Run | Optional (local only) |
| `RAZORPAY_KEY_ID` | Razorpay gateway merchant key ID | Required (Sandbox/Staging) |
| `RAZORPAY_KEY_SECRET` | Razorpay gateway merchant secret | Required (Sandbox/Staging) |
| `RAZORPAY_WEBHOOK_SECRET` | Razorpay webhook cryptographic secret | Required (Sandbox/Staging) |
| `R2_ACCOUNT_ID` | Cloudflare account ID used to derive the S3-compatible R2 endpoint | Required for file workflows |
| `R2_ACCESS_KEY_ID` | Cloudflare R2 S3 access key ID | Required for file workflows |
| `R2_SECRET_ACCESS_KEY` | Cloudflare R2 S3 secret access key | Required for file workflows |
| `R2_BUCKET_NAME` | Dedicated environment-specific object storage bucket name | Required for file workflows |
| `R2_SIGNED_URL_EXPIRES_SECONDS` | Signed download URL lifetime (60–900 seconds; default 900) | Optional |
| `GEMINI_API_KEY` | Google GenAI API key for AI assistant | Required |
| `WHATSAPP_API_TOKEN` | WhatsApp Cloud API token | Optional (Staging) |
| `GEMINI_MODEL` | Gemini model identifier (default is configured in the application) | Optional |
