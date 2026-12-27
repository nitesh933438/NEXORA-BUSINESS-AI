# NEXORA BUSINESS AI — Source Hardening Report

Date: 2026-11-13

## Changes made in this prepared source package

### Deployment and runtime
- Renamed the npm package to `nexora-business-ai` and set Node.js >=22.12.
- Added a production Dockerfile and `.dockerignore`.
- Updated the server to honor the platform-provided `PORT`.
- Added `npm start`, `npm run check`, database migration helper scripts, and Windows-compatible test environment handling.
- Added a GitHub Actions CI workflow for type-check, tests and frontend build.
- Rewrote README and deployment runbook to remove template defaults and unsupported claims.
- Added `DATABASE_URL` and opt-in TLS support for managed PostgreSQL providers.
- Added `GEMINI_MODEL` configuration, defaulting to `gemini-3.8-flash`.

### Security and integration hardening
- WhatsApp GET webhook verification now checks the organization's stored verification token.
- WhatsApp POST webhooks now require a valid Meta `X-Hub-Signature-256` signature over the raw request body.
- WhatsApp access tokens are encrypted at rest with AES-256-GCM. Configure `WHATSAPP_TOKEN_ENCRYPTION_KEY` as exactly 64 hexadecimal characters.
- WhatsApp configuration GET/POST responses no longer return stored access tokens or verification tokens.
- WhatsApp configuration UI now collects the webhook verification token and builds the callback URL from the current origin.
- Rate limiting now uses Express's proxy-aware `req.ip` rather than trusting the raw `X-Forwarded-For` header.
- Production Razorpay sandbox checkout/signature verification is blocked.
- Stripe checkout and payment verification are explicitly blocked in production because the Stripe adapter in the original source was not a real provider integration.
- Refund workflows now update transaction/invoice status only when the provider confirms `processed`; sandbox/unavailable refunds are not falsely marked as completed.

### UI polish and truthful marketing
- Added a subtle module page-enter animation with `prefers-reduced-motion` respected.
- Changed landing page local image paths to Vite asset imports so production builds can fingerprint and serve them.
- Removed unsubstantiated percentage/time-saving claims and the fabricated customer testimonial from the landing page.

## Verification performed here
- Extracted and inspected the supplied ZIP.
- Ran Node.js TypeScript syntax checks (`node --experimental-strip-types --check`) over the patched server, database, middleware, payment, encryption and test `.ts` files.
- Checked the archive for committed `.env`, service-account JSON, PEM and key files; none were found.

## Verification not performed
- `npm install` could not complete in this execution environment (dependency registry/network access timed out).
- Therefore `npm run check`, `npm test`, `npm run build`, Docker image build and browser visual testing were not run here.
- No connection was made to the user's Cloud SQL database. No live database schema or data was changed.
- No GitHub repository was created or pushed to.
- No external payment, Meta WhatsApp, SMTP or object-storage credentials were configured.

## Remaining production blockers / required user-side configuration
1. Generate and commit `package-lock.json` after `npm install` succeeds locally; the original archive had a Bun lockfile, which was removed because it no longer matched the updated npm package metadata.
2. Run the full checks locally and fix any compile/test issues they reveal.
3. Back up Cloud SQL and compare the live schema with `src/db/schema.ts`; the archive has no database dump or generated Drizzle migration history.
4. Set Firebase Admin Application Default Credentials / Cloud Run service account permissions.
5. Set `GEMINI_API_KEY` and verify model/API quota.
6. Generate a 32-byte hex key with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`, then set `WHATSAPP_TOKEN_ENCRYPTION_KEY` and `META_APP_SECRET`; re-save any existing legacy plaintext WhatsApp access tokens after deploying the new code.
7. Configure and test Razorpay test credentials and webhooks. Do not enable live checkout until provider verification passes.
8. Stripe is not ready for production in this snapshot.
9. Binary file storage and SMTP are not fully implemented/configured.
10. Automation worker and rate limiter are process-local. Keep Cloud Run max instances at 1 until a dedicated worker/shared limiter is implemented.
11. Configure a real production domain and Firebase authorized domains; no placeholder domains in the old runbook should be copied.

This package is a hardened deployment-preparation snapshot, not a claim that production deployment or all live integrations have been completed.


## Additional hardening pass
- Fixed billing webhook routing so unknown providers and Stripe are rejected instead of silently routed to Razorpay.
- Billing webhooks now require the exact raw request body for signature verification; JSON reserialization fallback was removed.
- Subscription payment verification now checks that the supplied provider order ID matches the organization-owned transaction, rejects non-Razorpay providers, and requires pending status before activation.
- Razorpay checkout now creates real provider orders for configured test/live keys; synthetic local orders are allowed only under NODE_ENV=test for automated tests.
- Subscription UI now opens the official Razorpay Checkout script and sends its signed callback to server-side verification. Removed the fake payment ID and fake signature flow.
- Applied the module-enter animation to the actual module workspace view (the CSS animation existed but was previously unused).
- Landing onboarding preview no longer claims a request was submitted; it explicitly tells visitors no request has been sent.
- Project creation and task creation controls are visibly disabled rather than pretending to work in this release.
- Updated the AI assistant model label so it does not hardcode an obsolete model name.

## Additional verification notes
- Node's built-in TypeScript syntax parser passed for all `.ts` files in the prepared source tree.
- `npm run check` was attempted but cannot complete because npm dependencies are not installed (`vite/client` types are missing). `npm install` timed out in this environment.
- Full JSX/TypeScript compilation, unit/integration tests, Vite production build, Docker build, and browser interaction tests remain unverified until dependencies can be installed.


## UI truthfulness and unfinished-module controls
- Landing-page onboarding form now explicitly states it is a preview and does not submit/store requests; removed the false local success state.
- Project creation and task creation buttons are disabled because their create APIs/forms are not present. Existing task status updates remain available.
- Email template sample rows and editor actions are disabled and labeled as illustrative/unavailable; SMTP and template persistence are not present.
- WhatsApp inbox no longer displays fake message preview or hardcoded online/encryption/window status claims.

## CI and local database checks
- Added an isolated PostgreSQL 16 service to GitHub Actions and a schema bootstrap step for the disposable CI database.
- Added explicit Drizzle config paths to database scripts and aligned its SQL user/password variable names with `.env.example`.
- Docker Compose now requires a user-supplied `POSTGRES_PASSWORD`; removed the hardcoded default credential.
- Expanded `.dockerignore` to exclude credential files and local database dumps.

## Additional known incomplete functionality
- Email template CRUD/editor, SMTP delivery, file/object storage, and public onboarding request submission are not implemented.
- Project and task creation APIs/UI are not implemented; the existing Kanban status update endpoint is present.
- WhatsApp template sync, attachment upload, and some inbox controls remain incomplete; Meta production credentials are not supplied.
- Stripe is deliberately disabled; Razorpay requires real test credentials for test checkout and live credentials for production.

## Final source snapshot verification
- Parsed all 65 `.ts` and `.tsx` files with the installed TypeScript parser: zero syntax diagnostics.
- Ran a runtime smoke test for AES-256-GCM secret encryption/decryption: passed.
- Ran Razorpay HMAC signature smoke tests for a valid signature and a mismatched order/payment payload: passed.
- Ran a production-mode smoke test confirming sandbox payment verification is rejected and order creation without live credentials throws: passed.
- `npm install` timed out because package registry access was unavailable. Consequently `npm run check` stops at missing `vite/client` types; the full test suite, Vite build, Docker build and CI workflow have not been executed.
- `package-lock.json` is not included. Generate it with `npm install` on the Windows development machine and commit it before relying on reproducible deployments.

## Final readiness assessment
This is a source-hardened development/release candidate, not a finished production SaaS. It is suitable for local dependency installation and the next round of full compile/test/browser verification. Do not connect production customers or live payments until the remaining items above and the live database reconciliation are complete.
