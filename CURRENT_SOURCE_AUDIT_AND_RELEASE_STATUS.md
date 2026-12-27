# NEXORA BUSINESS AI — Current Source Audit & Release Status

**Audit date:** 2026-12-15  
**Source package:** `nexora-business-ai.zip` supplied for this review  
**Scope:** Static archive/source inspection and safe packaging corrections.  
**This document supersedes older release summaries where their test counts or runtime targets differ.**

## Source package inspection

- ZIP opened and extracted successfully.
- 400 files were present in the extracted archive at the time of inspection.
- The test registry contains 74 test files: 23 unit and 51 integration.
- The Drizzle journal contains six entries, indexed 0–5, for migrations 0000–0005.
- No `.git` directory/history was included.
- No `.env` file, service-account JSON, or private-key file was found by the filename scan.
- `firebase-applet-config.json` has an empty `apiKey`; configure the actual Firebase Web API key through `VITE_FIREBASE_API_KEY` at build time. Do not put private server credentials in this file.
- The source snapshot did not contain a root `Dockerfile`, despite deployment documentation and `docker-compose.yml` referencing one.

## Safe corrections made in this handoff package

1. Added a Node.js 24.12 production Dockerfile. It builds the Vite frontend, installs production dependencies for runtime, runs as the non-root `node` user, includes the source/migrations needed by the server, and defines a `/healthz` health check.
2. Changed the Vite public-file guard to fail the build when blocked sensitive/archive files are present. It no longer deletes files from `public/` automatically.
3. Updated deployment-facing Node.js version references in `README.md` and `DEPLOYMENT_GUIDE.md` to match `package.json` and `.node-version` (`>=24.12.0`).
4. Added this current status report. Historical audit reports were not rewritten.

## Verification status

| Check | Status | Evidence / limitation |
|---|---|---|
| ZIP integrity | Pass | Archive extracted successfully |
| Test registry | Pass | 74 registered files: 23 unit + 51 integration |
| Migration journal | Pass | Six entries, idx 0–5 |
| Current migration 0004 hash | Blocked | Source hash is `47021d7f9cefab352a33421fb73d40e6e14596b6e3c23625ff8336728a522072`; production-recorded hash is `06a132670183d60d64b5db751cb2b06c824e0b2b3b50af43d0e3f58fe9a3dc3a` |
| Git history recovery | Blocked | ZIP does not contain `.git`; recover exact original migration from GitHub commit history |
| Node runtime in this audit container | Not compliant | Available runtime is Node v22.16.0; project requires >=24.12.0 |
| Docker build | Not run | Docker executable/daemon unavailable in this audit environment |
| Unit/integration tests | Not run in this archive review | Earlier AI Studio reports unit tests passed, but 51 integration files remain unverified as a complete set |
| Firebase client auth | Not ready from this ZIP alone | `apiKey` is blank; configure `VITE_FIREBASE_API_KEY` securely as build-time public config |
| Live external services | Not verified | Firebase, Neon, Gemini, R2, Razorpay, WhatsApp require authorized staging credentials and real E2E checks |

## Known product / integration limitations

These are not silently represented as completed:

- Stripe adapter is explicitly not implemented and must remain disabled.
- SMTP outbound email is documented as not implemented/configured in this source snapshot.
- WhatsApp and R2 adapters require live staging configuration and end-to-end verification.
- Payment checkout/webhook capabilities must be verified against provider sandbox credentials; keep paid checkout disabled until signed webhook and reconciliation tests pass.
- Real-time push broadcast behavior is not certified by this source-only audit.

## Required release gates — in order

1. Obtain a full Git clone or exact historical `0004_phase4d4_reporting_and_schedules.sql` from GitHub history. Verify raw-byte SHA-256 equals the production-recorded hash before any recovery work.
2. Do not run `db:recover-0004`, `db:migrate`, or `db:push` against production until the exact historical file is proven and a reviewed additive migration has been tested against a restored staging database.
3. Use Node.js >=24.12.0 and run `npm ci`, `npm run check`, `npm run db:verify-local`, `npm test`, and `npm run build`. Capture exit codes and logs. All 74 test files must be accounted for; a timeout is not a pass.
4. Build and run the new Dockerfile in an environment with Docker. Verify `/healthz`, `/readyz`, application startup, and graceful shutdown using staging-only database configuration.
5. Configure Firebase client API key at build time and Firebase Admin credentials only in the hosting secret manager.
6. Run staging E2E tests for authentication, organization/tenant isolation, core business modules, worker tick, file upload/download/delete, WhatsApp signatures, and payment sandbox/webhook reconciliation.
7. Verify database backups and perform a restore drill before considering production traffic.
8. Only after all gates pass, approve a controlled deployment with a rollback plan.

## Safety

No production database was accessed or modified during this source review. No migration was edited, no migration 0006 was created, and no commit, push, or deployment was performed. The source package is **not certified production-ready**.
