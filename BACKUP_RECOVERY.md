# NEXORA BUSINESS AI — Database Backup & Disaster Recovery Runbook (Neon PostgreSQL)

> **Safety Rule:** NEVER run destructive restore commands (`pg_restore --clean`, branch reset, or `DROP`) directly against the live production Neon branch without first creating a safety snapshot branch and validating the restore on an isolated recovery branch.

---

## 1. Architecture & Recovery Objectives
- **Primary Database:** Neon Serverless PostgreSQL (`DATABASE_URL` with `DB_SSL=true`).
- **Application Compute:** Node.js + Express backend hosted on Render; React + Vite frontend hosted on Cloudflare Pages.
- **Authentication:** Firebase Authentication (`nexora-business-ai-28f3d`).
- **Target Recovery Objectives (Controlled Commercial Beta):**
  - **RPO (Recovery Point Objective):** ≤ 15 minutes via Neon continuous WAL history / Point-in-Time Restore (PITR), backed by daily off-provider logical backups (`pg_dump`).
  - **RTO (Recovery Time Objective):** ≤ 60 minutes including isolated branch validation and Render cutover.

> **Prerequisite Check:** Confirm your active Neon plan's PITR history window (e.g., 24 hours on Free tier vs. 7–30 days on Launch/Scale) in the Neon Console before onboarding paying customers.

---

## 2. Safe Environment & Credential Handling

Never pass PostgreSQL passwords directly on the command line (visible in `ps` and shell history) and never commit credentials or `.dump` files into Git.

### Option A: Restricted `PGPASSFILE` (Recommended for Operator Workstations & Cron Runners)
```bash
# Create a restricted .pgpass file outside the repository
umask 077
cat <<'EOF' > "$HOME/.nexora-pgpass"
# hostname:port:database:username:password
ep-YOUR-DIRECT-ENDPOINT.region.aws.neon.tech:5432:neondb:neondb_owner:REPLACE_WITH_REAL_PASSWORD
EOF
chmod 600 "$HOME/.nexora-pgpass"

export PGPASSFILE="$HOME/.nexora-pgpass"
export PGSSLMODE="require"
export PGHOST="ep-YOUR-DIRECT-ENDPOINT.region.aws.neon.tech"
export PGPORT="5432"
export PGDATABASE="neondb"
export PGUSER="neondb_owner"
```

### Option B: Scoped Unpooled Connection Variable (CI / Secure Secret Store)
- Use Neon's **direct (unpooled)** connection string (NOT the `-pooler` hostname) for `pg_dump` and `pg_restore` to prevent PgBouncer transaction-pooling errors.
- Prefix interactive commands with a leading space (when `HISTCONTROL=ignorespace`) or load from a `chmod 600` file outside the repo, then unset immediately after completion:
  ```bash
  set +o history
  source "$HOME/.nexora-recovery.env"
  # ... run commands ...
  unset NEON_DIRECT_DATABASE_URL NEON_RECOVERY_DIRECT_URL DATABASE_URL
  set -o history
  ```

---

## 3. Automated & Manual Backup Procedures

### A. Pre-Release Neon Instant Branch Snapshot (Mandatory Before Every Migration)
1. Open **Neon Console → Project → Branches**.
2. Create a named snapshot branch from `main` (e.g., `snapshot-pre-0005-YYYYMMDD-HHMM`).
3. Verify local migration safety before applying any migration:
   ```bash
   npm run db:verify-local
   ```
4. Verify pre-migration readiness (read-only) against Neon:
   ```bash
   DATABASE_URL="$NEON_DIRECT_DATABASE_URL" DB_SSL=true npm run db:verify-pre-migration
   ```

### B. Daily Logical Backups via `pg_dump` (Off-Provider Copy)
Run from a secure job with PostgreSQL client tools (`pg_dump` / `pg_restore` v16+ matching Neon server major version):

```bash
set -euo pipefail
export BACKUP_DATE="$(date -u +%Y%m%dT%H%M%SZ)"
export BACKUP_DIR="${BACKUP_DIR:-$HOME/nexora-backups}"
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

export BACKUP_FILE="${BACKUP_DIR}/nexora_pg_${BACKUP_DATE}.dump"

# Uses PGHOST/PGUSER/PGDATABASE/PGPASSFILE/PGSSLMODE (no password in argv)
pg_dump \
  --format=custom \
  --compress=9 \
  --no-owner \
  --no-privileges \
  --verbose \
  --file="$BACKUP_FILE"

# Generate SHA-256 checksum
sha256sum "$BACKUP_FILE" > "${BACKUP_FILE}.sha256"

# Immediately verify archive integrity & required schema objects (non-destructive)
bash scripts/verify-backup-archive.sh "$BACKUP_FILE"
```

Upload `${BACKUP_FILE}` and `${BACKUP_FILE}.sha256` to an isolated off-provider bucket (e.g., dedicated Cloudflare R2 backup bucket with write-only/versioned retention keys).

---

## 4. Pre-Restore Verification Checklist

Before restoring any backup or performing a PITR cutover:
1. **Freeze risky writes:** Temporarily disable scheduled GitHub Actions worker ticks or enable maintenance mode on Render if incident writes are ongoing.
2. **Preserve forensic state:** Create a Neon branch named `forensic-pre-restore-YYYYMMDD-HHMM` from the current production branch so no evidence or post-incident records are lost.
3. **Verify backup artifact integrity (if using `pg_dump`):**
   ```bash
   bash scripts/verify-backup-archive.sh /path/to/nexora_pg_YYYYMMDDTHHMMSSZ.dump
   ```
4. **Capture baseline row counts from current production (read-only):**
   ```bash
   psql -X -v ON_ERROR_STOP=1 -c "
     SELECT
       (SELECT COUNT(*) FROM public.organizations) AS organizations,
       (SELECT COUNT(*) FROM public.users) AS users,
       (SELECT COUNT(*) FROM public.organization_memberships) AS memberships,
       (SELECT COUNT(*) FROM public.subscriptions) AS subscriptions,
       (SELECT COUNT(*) FROM public.customers) AS customers,
       (SELECT COUNT(*) FROM public.invoices) AS invoices,
       (SELECT COUNT(*) FROM public.audit_logs) AS audit_logs,
       (SELECT MAX(created_at) FROM public.audit_logs) AS latest_audit_at;
   "
   ```

---

## 5. Disaster Recovery & Restore Procedures

### Procedure A: Accidental Data Deletion or Bad Migration (Neon PITR Branch Restore)
1. Identify the exact UTC timestamp immediately prior to the incident from `audit_logs` or Render deployment logs.
2. In **Neon Console → Branches → Create Branch**, choose **Time (Point-in-Time)** and specify the target UTC timestamp. Name it `recovery-pitr-YYYYMMDD-HHMM`.
3. Run **Section 6 (Post-Restore Validation)** against `recovery-pitr-YYYYMMDD-HHMM`.
4. Decide cutover mode:
   - **Targeted tenant recovery (preferred if only one org was affected):** Export affected tenant rows (`WHERE organization_id = <orgId>`) from the PITR branch and re-import into production inside a transaction.
   - **Full branch cutover:** Update Render `DATABASE_URL` to point to the validated `recovery-pitr-*` branch (or promote/reset `main` in Neon Console after confirming `forensic-pre-restore-*` exists), then redeploy/restart Render.

### Procedure B: Full Logical Restore from Off-Provider `pg_dump`
1. Create a clean, isolated Neon recovery branch or database (never restore directly over live `main`).
2. Verify the archive first:
   ```bash
   bash scripts/verify-backup-archive.sh /path/to/nexora_pg_YYYYMMDDTHHMMSSZ.dump
   ```
3. Restore into the isolated recovery database using `PGPASSFILE` or scoped `NEON_RECOVERY_DIRECT_URL`:
   ```bash
   pg_restore \
     --dbname="$NEON_RECOVERY_DIRECT_URL" \
     --clean \
     --if-exists \
     --no-owner \
     --no-privileges \
     --single-transaction \
     --exit-on-error \
     /path/to/nexora_pg_YYYYMMDDTHHMMSSZ.dump
   ```
4. Execute **Section 6 (Post-Restore Validation)** before changing Render `DATABASE_URL`.

---

## 6. Post-Restore Validation Procedure

Run all four checks against the **isolated recovery branch** before routing production traffic:

### 1. Drizzle Migration Checksum & Schema Integrity Check
```bash
DATABASE_URL="$NEON_RECOVERY_DIRECT_URL" DB_SSL=true npm run db:verify-migrations
```
Expected output: `[MIGRATION_VERIFY_OK] Verified 6 applied journal migrations ...` including `0005_phase5a1_hardening`.

### 2. Core Data & Referential Integrity SQL Verification
```bash
psql "$NEON_RECOVERY_DIRECT_URL" -X -v ON_ERROR_STOP=1 <<'SQL'
SELECT
  (SELECT COUNT(*) FROM public.organizations) AS organizations,
  (SELECT COUNT(*) FROM public.users) AS users,
  (SELECT COUNT(*) FROM public.organization_memberships) AS memberships,
  (SELECT COUNT(*) FROM public.subscriptions) AS subscriptions,
  (SELECT COUNT(*) FROM public.invoices) AS invoices,
  (SELECT COUNT(*) FROM public.audit_logs) AS audit_logs,
  (SELECT COUNT(*) FROM public.account_deletion_requests) AS deletion_requests;

-- Verify no orphaned memberships exist
SELECT COUNT(*) AS orphaned_memberships
FROM public.organization_memberships m
LEFT JOIN public.organizations o ON o.id = m.organization_id
LEFT JOIN public.users u ON u.id = m.user_id
WHERE o.id IS NULL OR u.id IS NULL;

-- Verify sequences are synchronized above current MAX(id)
SELECT 'organizations' AS tbl, last_value, (SELECT COALESCE(MAX(id), 0) FROM public.organizations) AS max_id FROM public.organizations_id_seq
UNION ALL
SELECT 'users' AS tbl, last_value, (SELECT COALESCE(MAX(id), 0) FROM public.users) AS max_id FROM public.users_id_seq
UNION ALL
SELECT 'audit_logs' AS tbl, last_value, (SELECT COALESCE(MAX(id), 0) FROM public.audit_logs) AS max_id FROM public.audit_logs_id_seq;
SQL
```
Confirm `orphaned_memberships = 0` and every sequence `last_value >= max_id`.

### 3. Application Staging Smoke Check
Point a staging Render service at the recovery branch and verify:
- `GET /healthz` returns HTTP `200` (`status: "ok"`).
- `GET /readyz` returns HTTP `200` (`readiness.ready === true`).
- Firebase sign-in (`nexora-business-ai-28f3d`) loads `/api/me`, `/api/account/session-info`, and active workspaces.
- Tenant isolation holds across at least two organizations.

---

## 7. Rollback Procedure (If Post-Cutover Verification Fails)

If anomalies appear after switching production Render to a recovered branch or applying a release migration:
1. **Database Rollback:**
   - In Render Dashboard → Environment Variables, revert `DATABASE_URL` back to the untouched `forensic-pre-restore-YYYYMMDD-HHMM` (or `snapshot-pre-release-*`) Neon branch connection string.
2. **Application Code Rollback:**
   - In Render Dashboard → Deploys, trigger **Rollback to previous known-good deploy**.
   - In Cloudflare Pages → Deployments, roll back the frontend deployment if frontend schema expectations changed.
3. **Verify Recovery:**
   - Confirm `GET /healthz` and `GET /readyz` return `200 OK`.
   - Re-enable scheduled worker ticks only after verifying zero error alerts on `/api/super-admin/platform/health`.
4. **Post-Mortem:** Record incident timestamps, RPO/RTO achieved, and root cause in the operator runbook log.

---

## 8. Repeatable Monthly Restore Verification Drill

Before accepting live commercial customer data — and monthly thereafter:
1. Pull the most recent off-provider `.dump` + `.dump.sha256` archive into a clean staging workspace.
2. Run `bash scripts/verify-backup-archive.sh <dump_file>`.
3. Restore into a temporary Neon branch (`drill-restore-YYYYMMDD`) using Procedure B.
4. Execute Section 6 validation (migration verifier + SQL integrity queries + staging `/readyz` & auth smoke test).
5. Record drill date, archive timestamp, elapsed RTO, and verification outcome in your operations log, then delete the temporary `drill-restore-YYYYMMDD` branch.
