#!/usr/bin/env bash
# Non-destructive backup archive verification script for NEXORA BUSINESS AI (Neon PostgreSQL)
# Usage: bash scripts/verify-backup-archive.sh /path/to/nexora_pg_YYYYMMDDTHHMMSSZ.dump
#
# Performs read-only verification only — NEVER connects to or modifies any database.

set -euo pipefail

if [[ $# -lt 1 || -z "${1:-}" ]]; then
  echo "Usage: bash scripts/verify-backup-archive.sh <path-to-pg-dump-file>" >&2
  exit 1
fi

DUMP_FILE="$1"
SHA_FILE="${DUMP_FILE}.sha256"

if [[ ! -f "$DUMP_FILE" ]]; then
  echo "[BACKUP_VERIFY_FAILED] Dump file not found: $DUMP_FILE" >&2
  exit 1
fi

if [[ ! -s "$DUMP_FILE" ]]; then
  echo "[BACKUP_VERIFY_FAILED] Dump file is empty (0 bytes): $DUMP_FILE" >&2
  exit 1
fi

if [[ -f "$SHA_FILE" ]]; then
  echo "[BACKUP_VERIFY] Verifying SHA-256 checksum from $SHA_FILE..."
  (cd "$(dirname "$DUMP_FILE")" && sha256sum -c "$(basename "$SHA_FILE")")
else
  echo "[BACKUP_VERIFY_WARN] No sibling .sha256 file found at $SHA_FILE; computing digest for audit log:"
  sha256sum "$DUMP_FILE"
fi

if ! command -v pg_restore >/dev/null 2>&1; then
  echo "[BACKUP_VERIFY_FAILED] pg_restore is not installed in PATH. Install postgresql-client to verify archive TOC." >&2
  exit 1
fi

echo "[BACKUP_VERIFY] Inspecting PostgreSQL custom archive table of contents (read-only)..."
TOC_OUTPUT="$(pg_restore --list "$DUMP_FILE")"

REQUIRED_TABLES=(
  "organizations"
  "users"
  "organization_memberships"
  "subscriptions"
  "audit_logs"
  "rate_limit_buckets"
  "idempotency_keys"
  "account_deletion_requests"
)

MISSING_TABLES=()
for tbl in "${REQUIRED_TABLES[@]}"; do
  if ! grep -Eq "TABLE[[:space:]]+public[[:space:]]+${tbl}\b" <<<"$TOC_OUTPUT"; then
    MISSING_TABLES+=("$tbl")
  fi
done

if [[ ${#MISSING_TABLES[@]} -gt 0 ]]; then
  echo "[BACKUP_VERIFY_FAILED] Archive is missing required table definition(s): ${MISSING_TABLES[*]}" >&2
  exit 1
fi

ENTRY_COUNT="$(wc -l <<<"$TOC_OUTPUT" | tr -d ' ')"
echo "[BACKUP_VERIFY_OK] Verified archive '$DUMP_FILE' ($ENTRY_COUNT TOC entries; all ${#REQUIRED_TABLES[@]} required tables present)."
