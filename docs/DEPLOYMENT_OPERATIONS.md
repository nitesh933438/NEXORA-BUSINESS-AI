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

## 3. Local validation (Windows PowerShell)

```powershell
npm install
npm run check
npm test
npm run build
```

A `package-lock.json` is committed, but the current lockfile is not yet valid for `npm ci`: GitHub Actions reports missing platform-specific optional dependency entries (including Tailwind Oxide, esbuild, and lightningcss packages). Until the lockfile is regenerated and `npm ci` passes, keep CI and Docker on `npm install`. Regenerate the lockfile in a clean Node/npm environment, commit it with `package.json`, then switch to `npm ci` only after the exact CI command passes.

## 4. Container build and local smoke test

```powershell
docker build -t nexora-business-ai:local .
docker run --env-file .env -p 8080:8080 -e PORT=8080 nexora-business-ai:local
```

Check:

- `GET http://localhost:8080/healthz`
- `GET http://localhost:8080/readyz`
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
- `GET /readyz`: dependency readiness, including database health.

A passing health endpoint does not replace functional, security, payment or tenant-isolation tests.
