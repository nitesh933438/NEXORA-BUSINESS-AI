# NEXORA BUSINESS AI — Cloudflare Cron Worker (`nexora-cron-worker`)

Dedicated, free-tier Cloudflare Worker that executes every 15 minutes (`*/15 * * * *` UTC) via Cloudflare Cron Triggers and calls the NEXORA backend endpoint `POST /api/internal/worker/tick`.

## Design & Security Guarantees

- **No public HTTP routes**: `wrangler.jsonc` sets `"workers_dev": false` and `"preview_urls": false`, and the `fetch()` handler unconditionally returns `403 Forbidden`.
- **Authenticated backend calls**: Sends `Authorization: Bearer <WORKER_CRON_SECRET>` over HTTPS only (`PRODUCTION_BACKEND_URL` must be `https://...`).
- **No committed secrets**: `WORKER_CRON_SECRET` is stored strictly as an encrypted Cloudflare Worker Secret—never in `wrangler.jsonc`, `README.md`, or Git.
- **Bounded timeout & clean overlap**: Enforces `AbortSignal.timeout(60000)`. Treats HTTP `200` as success and HTTP `409` (`WORKER_TICK_IN_PROGRESS`) as a harmless overlap; fails loudly on `400`, `401`, `5xx`, network errors, and timeouts without automatic retries.
- **Sanitized logging**: Logs only HTTP status, timing, cron expression, and sanitized worker summary counters.

## Environment Configuration

| Name | Type | Description |
|---|---|---|
| `PRODUCTION_BACKEND_URL` | Plaintext Variable | HTTPS origin of your Render backend (e.g., `https://nexora-api.onrender.com`, no trailing `/api`) |
| `WORKER_CRON_SECRET` | Encrypted Secret | Shared bearer secret matching Render's `WORKER_CRON_SECRET` (minimum 32 random bytes recommended) |

## Deployment Commands (Run Locally When Ready to Deploy)

Run from `workers/cron-tick`:

1. Authenticate Wrangler with your Cloudflare account:
   ```bash
   npx wrangler login
   ```
2. Set the encrypted Worker secret (interactive prompt—never pass secrets in shell history or config files):
   ```bash
   npx wrangler secret put WORKER_CRON_SECRET
   ```
3. Deploy the Worker with `PRODUCTION_BACKEND_URL` configured as a non-secret variable:
   ```bash
   npx wrangler deploy --var PRODUCTION_BACKEND_URL:https://<your-render-service>.onrender.com
   ```
   *(Because `"keep_vars": true` is enabled in `wrangler.jsonc`, variables and secrets saved in the Cloudflare Dashboard are preserved across future `npx wrangler deploy` runs.)*

## Cloudflare Dashboard Configuration Instructions

1. Open **Cloudflare Dashboard -> Compute (Workers) -> Workers & Pages**.
2. Confirm your account is on the **Workers Free** plan with fewer than **5** existing Cron Triggers.
3. After deploying `nexora-cron-worker`, open the Worker's **Settings -> Variables and Secrets** and confirm:
   - `PRODUCTION_BACKEND_URL` is set as a **Variable** (`https://<your-render-service>.onrender.com`).
   - `WORKER_CRON_SECRET` is set as an **Encrypted Secret** (value matches `WORKER_CRON_SECRET` on Render).
4. Under **Settings -> Triggers -> Cron Triggers**, confirm `*/15 * * * *` is active. *(Cloudflare notes schedule changes can take up to 15 minutes to propagate.)*
5. Under **Settings -> Domains & Routes**, confirm `workers.dev` and preview URLs remain **Disabled** and no custom public routes are attached.
6. Monitor **Observability / Logs -> Cron Events** for `200` (`[NEXORA_CRON_TICK_OK]`) runs and verify Super Admin Health Diagnostics on your backend before disabling the `schedule:` block in `.github/workflows/scheduled-worker-tick.yml`.
