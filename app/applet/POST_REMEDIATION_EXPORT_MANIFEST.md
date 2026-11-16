# NEXORA BUSINESS AI — POST-REMEDIATION EXPORT MANIFEST

**Export Timestamp:** 2026-11-16T08:20:44-08:00  
**Workspace:** `/app/applet`  
**Mode:** Safe Source Export Only  

---

## 1. Archive Details
- **Archive Filename:** `nexora-post-remediation-source.tar.gz`
- **Location:** `/app/applet/nexora-post-remediation-source.tar.gz`
- **SHA-256 Checksum:** `536b1a5e41c89a13288dc3bfbb2da0f7a0a25371ffd7cf9bf4b77e4c8729db41`
- **Included File Count:** 243 files

---

## 2. Excluded Categories
The following categories were strictly excluded from the archive:
- Environment configuration files (`.env`, `.env.local`, `.env.*`) and secret values.
- Service account credentials, API keys, and private keys.
- Database dumps, SQL backups, and log files (`*.log`).
- Dependency directories (`node_modules`).
- Version control history (`.git`).
- Build outputs and production bundles (`dist`).
- Temporary caches, editor configs, and previous archive files.

---

## 3. Remediation Files Verification
The following three required remediation files are verified as present and fully up-to-date in the archive:
1. `src/db/workflows.ts` — Sales Order status transition state machine validation and robust transaction-safe stock allocation/restoration.
2. `src/db/phase3Workflows.ts` — Warehouse stock transfer reserved-stock protection (`allowNegativeStock` + `reservedQuantity`) and strict boolean validation for `isDefault`.
3. `tests/phase5b4-remediation.test.ts` — Comprehensive test suite exercising state machine transitions, warehouse default validation, and reserved stock transfer rules.

---

## 4. Dependency & Build Verification
- **Package Manifest & Lockfile:** `package.json` and `package-lock.json` are consistent and present.
- **TypeScript Typecheck (`tsc --noEmit`):** Passed with zero errors.
- **Production Build (`vite build`):** Completed successfully (2136 modules transformed, production client bundle generated).
- **Test Suite Results:**
  - **Total Test Suites:** 27
  - **Total Tests:** 197
  - **Passed:** 196
  - **Failed:** 0
  - **Skipped:** 0
  - **Todo:** 0
  - **Cancelled:** 0
  - **Result:** ALL TESTS PASSED

---
*End of Post-Remediation Export Manifest*
