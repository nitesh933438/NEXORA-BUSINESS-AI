# NEXORA BUSINESS AI — Project Handoff

This archive contains the project source and supporting documentation. Start with `README.md`, then review `FINALIZATION_STATUS.md` and `PRODUCTION_BLOCKERS.md` before deploying.

## Runtime

- Required Node.js: `>=24.12.0` (see `package.json` and `.node-version`)
- Install: `npm ci`
- Type check: `npm run check`
- Tests: `npm run test:all`
- Production frontend build: `npm run build`

## Safety warning

Do not run `npm run db:migrate` or any production migration until the historical 0004 hash mismatch described in `FINALIZATION_STATUS.md` is resolved and staging verification is complete. Never put real credentials in this archive; configure secrets in the relevant hosting provider's secret manager.
