# NEXORA BUSINESS AI — STAGING DEPLOYMENT REPORT (PHASE PR-2.2)

**Workspace:** `/app/applet`  
**Mode:** CONTROLLED STAGING RESOURCE PROVISIONING  
**Status:** BLOCKED / REQUIRES USER ACTION (External SaaS Dashboards)

---

## 1. Resource Provisioning Status

| Resource / Service | Provider | Status | Notes |
| :--- | :--- | :--- | :--- |
| **Frontend & Backend Compute** | Render / Cloud Run | BLOCKED | Requires user login to Render / Google Cloud Console to create web service and link GitHub repository. |
| **Staging Database** | Neon / Supabase | BLOCKED | Requires user login to Neon / Supabase dashboard to create isolated staging PostgreSQL instance and obtain `DATABASE_URL`. |
| **Object Storage Bucket** | Cloudflare R2 | BLOCKED | Requires user login to Cloudflare dashboard to create staging bucket and S3-compatible API keys. |
| **Firebase Staging Domain** | Firebase Auth | VERIFIED | Firebase Auth configured; requires adding staging domain to authorized redirect domains in Firebase Console. |

---

## 2. Action Required by User
To complete staging deployment:
1. Provision a free-tier Neon PostgreSQL database and copy the connection string.
2. Provision a Cloudflare R2 bucket and generate S3 credentials.
3. Deploy the repository to Render as a Web Service (Node.js runtime, build: `npm run build`, start: `tsx server.ts`).
4. Inject environment variables as documented in `STAGING_ENVIRONMENT_VARIABLES.md`.
