# NEXORA BUSINESS AI

**Your Complete AI-Powered Business Operating System**

NEXORA BUSINESS AI is a multi-tenant business management application built with React, TypeScript, Express, PostgreSQL, Drizzle ORM, Firebase Authentication and the Gemini API.

## Main modules

- Dashboard and AI Business Assistant
- CRM, Leads, Sales and Orders
- Products, Inventory, Purchasing and Warehouses
- Quotations, Invoices, Income and Expenses
- HR, Attendance, Projects and Team Management
- Marketing, WhatsApp and Notifications
- Visual Automation and Analytics
- Subscription Billing and Super Admin

## Requirements

- Node.js 24.12.0 or newer
- npm 10 or newer
- PostgreSQL database
- Firebase project with Google sign-in enabled
- Gemini Developer API key for AI features

## Local development (Windows PowerShell)

```powershell
Copy-Item .env.example .env
npm install
npm run dev
```

Set the required values in `.env` before using database-backed routes. For tests, point `DATABASE_URL` to a disposable PostgreSQL database that contains no real business data; `db:push:test` creates the schema there. This command is destructive to the target schema: use only a disposable test database and never point it at Cloud SQL production. Never commit `.env` or service-account credentials.

Open `http://localhost:3000`.

## Checks

```powershell
npm run check
npm run db:push:test  # isolated TEST database only
npm test
npm run build
```

## Production container

```powershell
docker build -t nexora-business-ai .
docker run --env-file .env -p 8080:8080 -e PORT=8080 nexora-business-ai
```

The server serves the built React application and the Express API from one origin. Cloud Run provides the `PORT` environment variable automatically.

## Database configuration

For managed PostgreSQL providers, set:

- `DATABASE_URL`: full PostgreSQL connection URL
- `DB_SSL=true`: enables TLS certificate validation

For direct PostgreSQL / Cloud SQL TCP configuration, use `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, and `SQL_DB_NAME`. For Cloud SQL on Google Cloud, prefer the Cloud SQL connector or Cloud SQL Auth Proxy rather than exposing the database publicly.

**Important:** the GitHub repository includes an initial Drizzle migration (`drizzle/0000_violet_venus.sql`) and journal, but no database dump or evidence that an existing live database matches that migration. Back up any existing database and reconcile its live schema before applying migrations or changing providers. Do not run schema push against production without a reviewed migration plan.

## Firebase Admin authentication

On Google Cloud Run, attach a dedicated service account with the required Firebase Authentication permissions and use Application Default Credentials / Workload Identity. For local development, set `GOOGLE_APPLICATION_CREDENTIALS` to a local service-account JSON path. Keep that file outside the repository.

The browser Firebase configuration in `firebase-applet-config.json` is public client configuration. Configure authorized domains and API restrictions in Firebase / Google Cloud Console.

## Gemini

Set `GEMINI_API_KEY`. The model can be overridden with `GEMINI_MODEL`; the default is `gemini-3.8-flash`.

## External integrations — not ready until configured and verified

- Razorpay: configure live keys and webhook secret, then complete end-to-end payment verification in Razorpay test mode before enabling live checkout.
- WhatsApp: configure each organization's Meta Cloud API credentials, set `META_APP_SECRET`, and register the organization-specific webhook verification token. The webhook now rejects requests without valid Meta signatures.
- Cloudflare R2: the S3-compatible storage adapter is implemented. Provision an isolated staging bucket and verify upload, signed download, deletion, and access controls before enabling file workflows. SMTP outbound email is not implemented/configured in this snapshot.
- Stripe: the adapter in this snapshot is not production-ready. Do not enable live Stripe payments.

## Health endpoints

- `GET /healthz`: process liveness
- `GET /readyz`: database/dependency readiness

## Deployment notes

The application currently starts an automation queue poller in the web process. Run only one instance until the worker is split into a dedicated service or the queue is made safe for horizontally scaled workers. The current in-memory rate limiter is per instance; use a shared store for multi-instance production deployments.

Review `docs/DEPLOYMENT_OPERATIONS.md` before production deployment.
