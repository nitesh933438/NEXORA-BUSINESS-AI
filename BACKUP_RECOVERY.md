# Nexora Business AI — Backup & Disaster Recovery Runbook

**Scope:** PostgreSQL Database Backup, Retention, Restoration, RPO, and RTO  

---

## 1. Backup Strategy
- **Automated Daily Snapshots:** Managed PostgreSQL providers (Google Cloud SQL, AWS RDS, Supabase, Neon) must have automated daily backups enabled.
- **Logical Backups (pg_dump):** For bare-metal or self-hosted PostgreSQL instances, run scheduled cron jobs executing encrypted logical backups:
  ```bash
  pg_dump -Fc --no-owner --no-acl "$DATABASE_URL" | gzip > /secure/backups/nexora_db_$(date +%Y%m%d_%H%M%S).dump.gz
  ```
- **Frequency:** Full daily backups + continuous WAL (Write-Ahead Logging) archiving for point-in-time recovery (PITR).

---

## 2. Retention & Storage Policy
- **Daily Backups:** Retained for 30 rolling days.
- **Weekly Backups:** Retained for 12 weeks.
- **Monthly Backups:** Retained for 12 months.
- **Storage Encryption:** All backup artifacts must be encrypted at rest (AES-256) and stored in isolated storage buckets with strict IAM read restrictions.

---

## 3. Recovery Objectives
- **Recovery Point Objective (RPO):** < 5 minutes (achieved via continuous WAL archiving).
- **Recovery Time Objective (RTO):** < 30 minutes for complete database restoration and health check verification.

---

## 4. Disaster Recovery & Restore Procedure
1. **Provision Isolated Recovery Instance:** Spin up a clean PostgreSQL instance.
2. **Restore Database Schema & Data:**
   ```bash
   gunzip -c nexora_db_backup.dump.gz | pg_restore --clean --if-exists --no-owner --no-acl -d "$RECOVERY_DATABASE_URL"
   ```
3. **Verify Integrity:** Run application migrations/checks and invoke `GET /readyz` against the recovery instance.
4. **Switch Traffic:** Point application connection strings (`DATABASE_URL`) to the restored instance after DNS/routing verification.

---

## 5. Recovery Verification Checklist
- [ ] Verify database connectivity and schema integrity.
- [ ] Confirm tenancy isolation and user authentication tables intact.
- [ ] Verify subscription billing and ledger state.
- [ ] Run test suite against restored database.
