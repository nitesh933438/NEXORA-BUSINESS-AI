# NEXORA BUSINESS AI — GITHUB SYNC MANIFEST (PHASE PR-2.4)

**Workspace:** `/app/applet`  
**Mode:** CONTROLLED SOURCE EXPORT PREPARATION  
**Export Archive:** `nexora-business-ai-staging-source.tar.gz`  
**SHA-256 Checksum:** `ca6962c0a536b145fdea7795b30a4d19fa7544c92039891bb630ffe37d234797`  

---

## 1. Included File Categories
- **Frontend Source (`/src`, `/index.html`, `/vite.config.ts`):** React components, views, context providers, utility libraries, styling definitions (`src/index.css`), and asset configurations.
- **Backend Source (`/server.ts`, `/src/db`, `/src/services`, `/src/middleware`):** Express server, Drizzle ORM schemas, workflows, storage integrations, authentication, and platform modules.
- **Automated Tests (`/tests`):** 13 comprehensive test files covering security, CRM, inventory, billing, super admin, storage, and themes (196 tests / 27 suites).
- **Deployment & Staging Documentation:** GitHub Actions CI workflow (`.github/workflows/ci.yml`), migration guides, staging environment variable inventories, smoke test protocols, and rollback guides.
- **Dependency Manifests:** `package.json` and `package-lock.json`.

---

## 2. Excluded File Categories (Security & Hygiene)
- **Dependencies:** `node_modules/`
- **Build Artifacts & Caches:** `dist/`, `build/`, `.vite/`, `coverage/`
- **Environment & Credentials:** `.env`, `.env.*`, `*service-account*.json`, `*firebase-adminsdk*.json`, `*.pem`, `*.key`
- **Local Databases & Logs:** `*.dump`, `*.sql.gz`, `*.sqlite`, `*.log`, `npm-debug.log*`
- **OS & Editor Artifacts:** `.DS_Store`, `Thumbs.db`, `.vscode/`, `.idea/`, `.git/`

---

## 3. Secret Scan Result
- **Result:** **PASS (Zero Secrets Detected)**
- No hardcoded API keys, database connection strings, Firebase service account keys, or webhook secrets were found in the exported source tree.

---

## 4. Build & Test Results
- **TypeScript Check (`tsc --noEmit`):** Passed with zero errors.
- **Automated Tests (`npm test`):** 196 tests / 27 suites passed (`0 failures`).
- **Production Build (`vite build`):** Succeeded cleanly.
