# NEXORA BUSINESS AI — Deployment and Operations Runbook

This runbook describes the deployment shape supported by the current source snapshot. Replace all example values with your own Google Cloud project, region, service names and Secret Manager entries. No example domain or project ID in this document is a real configured resource.

## 1. Current application topology

- One Node.js / Express service serves the built React SPA and `/api/*` routes from the same origin.
- PostgreSQL is accessed through `DATABASE_URL` or the legacy `SQL_HOST` / `SQL_USER` / `SQL_PASSWORD` / `SQL_DB_NAME` settings.
- Firebase Authentication verifies browser sign-in; Firebase Admin uses Application Default Credentials on Google Cloud.
- Gemini calls are made server-side using `GEMINI_API_KEY` and `GEMINI_MODEL`.
- The automation queue poller currently runs in the web process. Keep the service at one instance until a dedicated worker or distributed queue lock is implemented.
- Rate limiting is currently in-memory and per process. Use a shared store before horizontal scaling.

## 2. Required environment configuration

Required for a functional production deployment:

- `NODE_ENV=production`
- `PORT` (Cloud Run supplies this automatically)
- `DATABASE_URL` and `DB_SSL=true` for a managed TLS PostgreSQL provider, or the SQL_* values for a trusted Cloud SQL connector / proxy path
- `GEMINI_API_KEY` for AI features
- Firebase Admin Application Default Credentials via a dedicated Cloud Run service account
- `META_APP_SECRET` and `WHATSAPP_TOKEN_ENCRYPTION_KEY` if WhatsApp is enabled (generate the encryption key with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`)

Payment and email variables must be stored in Secret Manager, never in Git or a plain committed file. Do not enable live payment features until their provider test flows and webhooks pass end-to-end tests.

## 3. Local validation (Node.js 24.12+)

```powershell
npm ci
npm run check
npm run db:verify-local
npm run test:all
npm run build
```

Runtime targets are standardized on **Node.js 24.12+** (`package.json` `engines.node: ">=24.12.0"`, `.node-version: 24.12.0`, GitHub Actions workflows, and `Dockerfile` `node:24-bookworm-slim`). `package-lock.json` is maintained with platform optional dependencies so `npm ci` runs deterministically in CI, Docker, and production migration workflows.

## 4. Container build and local smoke test

```powershell
docker build -t nexora-business-ai:local .
docker run --env-file .env -p 3000:3000 nexora-business-ai:local
```

`Dockerfile` defaults to `ENV PORT=3000` (`EXPOSE 3000`), matching `server.ts` (`process.env.PORT || 3000`) and `docker-compose.yml` (`3000:3000`). Managed platforms (Render, Cloud Run) can override `PORT` via runtime environment variables (e.g., `-e PORT=8080 -p 8080:8080`).

Check:

- `GET http://localhost:3000/healthz`
- `GET http://localhost:3000/readyz`
- Landing page loads and image assets return HTTP 200
- Firebase sign-in works on an authorized domain
- Authenticated `/api/me` returns the expected workspace memberships

## 5. Cloud Run deployment outline

1. Create a Google Cloud project and enable Cloud Run, Artifact Registry, Secret Manager and the Cloud SQL API if Cloud SQL remains in use.
2. Create a dedicated runtime service account with only the permissions needed for Cloud SQL connectivity, Secret Manager access and Firebase Admin verification.
3. Create secrets in Secret Manager for database credentials, Gemini, payment provider credentials and Meta app secret.
4. Build and push the Docker image to Artifact Registry.
5. Deploy the container to Cloud Run with `--allow-unauthenticated` only if the public landing page should be reachable; API authorization remains enforced by Firebase middleware.
6. Set Cloud Run maximum instances to `1` initially because the automation worker and rate limiter are process-local.
7. Verify `/healthz`, `/readyz`, sign-in, tenant isolation and core workflows before directing users to the service.
8. Configure Firebase Authentication authorized domains to include the final Cloud Run URL and any custom domain.

Example command template (replace every placeholder):

```powershell
gcloud run deploy nexora-business-ai `
  --image REGION-docker.pkg.dev/PROJECT_ID/REPOSITORY/nexora-business-ai:TAG `
  --region REGION `
  --platform managed `
  --allow-unauthenticated `
  --max-instances 1 `
  --set-env-vars NODE_ENV=production,GEMINI_MODEL=gemini-3.8-flash,DB_SSL=true `
  --set-secrets DATABASE_URL=DATABASE_URL_SECRET:latest,GEMINI_API_KEY=GEMINI_API_KEY_SECRET:latest,META_APP_SECRET=META_APP_SECRET:latest
```

Do not paste real secret values into commands, chat, source files or GitHub Actions logs.

## 6. Database safety and migration policy

- Take a fresh Cloud SQL backup before any migration or provider change.
- The repository contains an initial Drizzle migration (`drizzle/0000_violet_venus.sql`) and migration journal, but no SQL backup and no verified record that an existing live database matches this migration.
- Compare the live database schema with both the migration and `src/db/schema.ts`; do not assume their table counts or migration state match.
- Generate migrations in a development database, review every SQL statement, test on a restored copy, and only then apply to production.
- Do not run `drizzle-kit push` against production as a shortcut.
- Keep Cloud SQL intact until the replacement database is fully validated and a rollback window has passed.

## 7. External integration release gates

### Payments

- Razorpay sandbox checkout must be tested with real Razorpay test credentials and signed webhooks before launch.
- Production mode rejects the built-in Razorpay sandbox order/signature path. Only the Razorpay webhook endpoint is enabled in this release; Stripe webhook requests are rejected.
- The Stripe adapter is incomplete and is blocked from production checkout in this release.
- Never describe a simulated refund as a completed refund. Sandbox refunds now return a simulated status; Razorpay live refunds call the provider API.

### WhatsApp

- GET webhook verification checks the organization's stored verification token.
- WhatsApp access tokens are encrypted at rest using AES-256-GCM; set `WHATSAPP_TOKEN_ENCRYPTION_KEY` to exactly 64 hex characters and re-save any legacy plaintext credentials after setting the key.
- POST webhook requests require `META_APP_SECRET` and a valid `X-Hub-Signature-256` signature over the raw request body.
- Configure Meta's webhook callback and subscribed fields in the Meta developer console and test inbound messages and delivery-status updates.

### Storage and email

- The Cloudflare R2 S3-compatible adapter is implemented and requires `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, and an explicitly provisioned `R2_BUCKET_NAME` in each environment. Live provider behavior has not yet been verified; test upload, signed download, deletion, tenant isolation, and failure handling against a dedicated staging bucket before enabling file workflows.
- SMTP outbound email is not implemented/configured in this source snapshot. Do not advertise outbound email as production-ready.

## 8. Scaling and operations

Before increasing Cloud Run maximum instances:

- Move automation queue polling to a dedicated worker service or implement database-backed distributed locking (`FOR UPDATE SKIP LOCKED`).
- Replace the in-memory rate limiter with a shared store.
- Complete live Cloudflare R2 staging verification before enabling uploaded-file workflows.
- Add structured error reporting, alerting and backup-restore drills.
- Load-test the database pool and API concurrency.

## 9. Health endpoints

- `GET /healthz`: process liveness.
- `GET /readyz`: dependency readiness, including database health and launch readiness flags.

A passing health endpoint does not replace functional, security, payment or tenant-isolation tests.

## 10. Controlled Beta Production Architecture (Cloudflare Pages + Render + Neon PostgreSQL)

### 10.1 Frontend (Cloudflare Pages — `nexora-business-ai.pages.dev`)
- **Node.js runtime**: `.node-version` specifies `24.12.0`. Confirm in **Cloudflare Dashboard -> Pages -> Settings -> Environment variables** that any manual `NODE_VERSION` override is either removed or set to `24.12.0` (or `24`).
- **Build command**: `npm ci && npm run build`
- **Build output directory**: `dist`
- **SPA routing fallback**: `public/_redirects` (`/* /index.html 200`) ensures deep links render the React SPA cleanly.
- **Required build-time environment variables**:
  - `VITE_FIREBASE_API_KEY` (Web API key from Firebase project `nexora-business-ai-28f3d`)
  - `VITE_FIREBASE_AUTH_DOMAIN=nexora-business-ai-28f3d.firebaseapp.com`
  - `VITE_FIREBASE_PROJECT_ID=nexora-business-ai-28f3d`
  - `VITE_FIREBASE_APP_ID=1:1048338897260:web:f1046eb27fb91656f57b49`
  - `VITE_FIREBASE_MESSAGING_SENDER_ID=1048338897260`
  - `VITE_API_BASE_URL=https://<your-render-service>.onrender.com`
  - `VITE_SUPPORT_EMAIL`, `VITE_PRIVACY_EMAIL`, `VITE_LEGAL_ENTITY_NAME`, `VITE_LEGAL_JURISDICTION`
- **Firebase Console requirement**: Add `nexora-business-ai.pages.dev` (and any preview or custom domain) under **Firebase Console -> Authentication -> Settings -> Authorized domains**.

### 10.2 Backend (Render Web Service + Neon PostgreSQL)
- **Node.js runtime (Dashboard Check Required)**: Render honors `.node-version` (`24.12.0`) and `package.json` `engines.node` (`>=24.12.0`), unless overridden by a dashboard `NODE_VERSION` environment variable. Verify in **Render Dashboard -> Service -> Environment** that `NODE_VERSION` is unset or set to `24.12.0` (cannot be changed automatically from source alone).
- **Build command**: `npm ci && npm run build` (confirm in Render Dashboard -> Settings -> Build Command)
- **Pre-deploy verification**: `npm run db:verify-pre-migration`
- **Start command**: `npm start` (`tsx server.ts`) — Render supplies `PORT` automatically at runtime and `server.ts` respects `process.env.PORT`.
- **Required runtime environment variables**:
  - `NODE_ENV=production`
  - `DATABASE_URL=postgresql://<user>:<password>@<ep-hostname>.<region>.aws.neon.tech/<dbname>?sslmode=require`
  - `DB_SSL=true`
  - `FIREBASE_PROJECT_ID=nexora-business-ai-28f3d`
  - `FIREBASE_SERVICE_ACCOUNT_JSON` (or `FIREBASE_CLIENT_EMAIL` + `FIREBASE_PRIVATE_KEY`)
  - `CORS_ALLOWED_ORIGINS=https://nexora-business-ai.pages.dev` (never `*` in production)
  - `ENABLE_PAID_CHECKOUT=false` (mandatory during controlled beta so no live customer funds are collected)
  - `DEFAULT_TRIAL_DAYS=14`
  - `WORKER_CRON_SECRET` (minimum 32-byte random hex secret for `/api/internal/worker/tick`)

### 10.3 Backup & Point-in-Time Recovery (PITR) Procedure (Neon PostgreSQL)
1. **Verify Neon PITR Retention Window**:
   - In the Neon Console (**Project Settings -> Storage / History Retention**), confirm the Point-in-Time Restore window is active (minimum 7 days recommended for beta; 14–30 days for commercial production).
2. **Create On-Demand Logical Archive Backup (`pg_dump`)**:
   - Before any schema migration or major release, export an encrypted custom-format dump and SHA-256 digest:
     ```bash
     DUMP_FILE="nexora_pg_$(date -u +%Y%m%dT%H%M%SZ).dump"
     pg_dump --format=custom --no-owner --no-acl --file="$DUMP_FILE" "$DATABASE_URL"
     sha256sum "$DUMP_FILE" > "${DUMP_FILE}.sha256"
     ```
3. **Non-Destructive Archive Verification**:
   - Run the read-only verification script (never connects to or alters any database):
     ```bash
     bash scripts/verify-backup-archive.sh "$DUMP_FILE"
     ```
4. **Non-Destructive Restore Drill to an Isolated Neon Branch**:
   - **CRITICAL**: Never run destructive restore tests against the production primary branch.
   - In Neon Console (**Branches -> Create Branch**), create an isolated recovery branch (`recovery-drill-YYYYMMDD`) from either a historical timestamp (PITR) or a clean branch target.
   - If testing logical dump restoration onto an empty isolated branch:
     ```bash
     pg_restore --clean --if-exists --no-owner --no-acl --dbname="$ISOLATED_BRANCH_DATABASE_URL" "$DUMP_FILE"
     ```
5. **Recovery Verification Checklist**:
   - Against `$ISOLATED_BRANCH_DATABASE_URL`, run:
     1. `DATABASE_URL="$ISOLATED_BRANCH_DATABASE_URL" npm run db:verify-migrations` (confirms all 6 migrations `0000`–`0005` match immutable hashes and all required schema columns/indexes exist).
     2. Verify row counts on core tenant tables (`organizations`, `users`, `organization_memberships`, `subscriptions`, `invoices`, `audit_logs`).
     3. Boot a staging backend pointed at `$ISOLATED_BRANCH_DATABASE_URL` and confirm `GET /healthz` and `GET /readyz` return HTTP 200.
     4. Delete the temporary Neon recovery branch once verification completes.

### 10.4 Operational Incident & Rollback Procedure
1. **Frontend Rollback (Cloudflare Pages)**:
   - Navigate to **Cloudflare Dashboard -> Pages -> nexora-business-ai -> Deployments**, locate the last known-good production deployment, and click **Rollback to this deployment** (takes effect in <30 seconds).
2. **Backend Rollback (Render)**:
   - Navigate to **Render Dashboard -> Service -> Events / Deploys**, select the previous passing commit deployment, and click **Rollback to this deploy**.
3. **Database Rollback Safety**:
   - Because all production migrations (`0000`–`0005`) follow an additive-only, immutable-hash contract (`verifyProductionMigrations.ts`), rolling back the backend binary to the previous release remains schema-compatible without dropping columns or tables.
   - If data corruption occurs, create a Neon PITR branch at the exact pre-incident timestamp, run the Section 10.3 Recovery Verification Checklist, and switch `DATABASE_URL` on Render to the verified recovery branch endpoint.

