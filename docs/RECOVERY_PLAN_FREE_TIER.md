# NEXORA Recovery Plan (Free-tier-first)

Date: 2026-11-25

## Current confirmed blockers
- Render staging API service is suspended because its free usage limit was reached. The dashboard says it stays suspended until the next billing period unless its compute plan is upgraded.
- Neon staging primary compute is suspended/unavailable. SQL Editor returns: "The compute isn't available yet. It may be transitioning or not ready. Try again in a few moments."
- Google browser sign-in had been restored by adding the Render hostname to Firebase Auth authorized domains, but API user synchronization still previously failed because the PostgreSQL `users` relation was missing.
- Source repository is GitHub; hosting suspensions do not delete source code.

## Safety rules
- Do not upgrade paid plans or add billing details.
- Do not delete/recreate the Neon project, branch, database, or compute.
- Do not apply migrations or schema push to the existing database until its target database/branch and backup/recovery state are verified.
- Never copy secrets into Git, chat, or logs.
- Work in a recovery branch and review changes before merging to main.

## Recovery sequence
1. Keep main unchanged; create a recovery branch for infrastructure changes.
2. Recover Neon compute or request provider support. Verify database name, branch, tables, and migration state before making schema changes.
3. Decide on a free PostgreSQL provider only after comparing current free-tier limits and whether the data can be safely migrated/exported. Do not migrate while the source is inaccessible.
4. Choose a free backend host. Render free monthly limit has been reached; avoid restarting or redeploying there as a workaround. Cloudflare Workers/Pages Functions are a possible free platform but this Express server is not directly compatible without an adaptation/rewrite. Verify platform quotas and compatibility before committing to that route.
5. Implement health checks, startup configuration, and provider-specific deployment changes in the recovery branch.
6. Run local checks: `npm run check`, `npm test`, `npm run build`; then test `/healthz`, `/readyz`, Google login, `/api/me`, workspace creation, and critical CRUD workflows.
7. Only after review and explicit approval, merge to main and deploy. Do not enable multi-instance deployment until the in-process automation poller and rate limiter are made safe for scaling.

## Current source architecture
- React/Vite client, Express/Node server
- PostgreSQL + Drizzle
- Firebase Authentication/Admin
- Gemini API
- Cloudflare R2 adapter
- Express API and static SPA served from one origin

## Known production-readiness caveats from source/docs
- The automation queue poller runs in the web process; use a single instance until worker/locking changes are implemented.
- Rate limiting is process-local.
- Firebase Admin expects Application Default Credentials in production.
- R2 live integration and external payment/WhatsApp integrations require independent end-to-end verification.
- Do not claim all modules are fully functional until workflows are tested against a live database.
