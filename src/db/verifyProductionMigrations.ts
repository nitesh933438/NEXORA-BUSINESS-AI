import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

export interface JournalEntry {
  idx: number;
  version: string;
  when: number;
  tag: string;
  breakpoints: boolean;
}

export interface JournalFile {
  version: string;
  dialect: string;
  entries: JournalEntry[];
}

export interface ExpectedMigrationRecord {
  idx: number;
  tag: string;
  when: number;
  hash: string;
}

export interface AppliedMigrationRow {
  id?: number | string;
  hash: string;
  created_at: number | string;
}

export interface QueryResultLike<T = Record<string, unknown>> {
  rows: T[];
}

export type SqlQueryExecutor = (sql: string) => Promise<QueryResultLike<any>>;

export const REQUIRED_STOCK_TRANSFER_TABLES = [
  'public.stock_transfers',
  'public.stock_transfer_items',
] as const;

export const REQUIRED_PHASE_4D4_TABLES = [
  'public.report_schedules',
  'public.report_executions',
] as const;

export const REQUIRED_PHASE_5A1_TABLES = [
  'public.rate_limit_buckets',
  'public.idempotency_keys',
  'public.account_deletion_requests',
] as const;

export const ALL_REQUIRED_TABLES = [
  ...REQUIRED_STOCK_TRANSFER_TABLES,
  ...REQUIRED_PHASE_4D4_TABLES,
  ...REQUIRED_PHASE_5A1_TABLES,
] as const;

export const REQUIRED_PREREQUISITE_TABLES_FOR_4D4 = [
  'public.organizations',
  'public.users',
  'public.saved_reports',
] as const;

export const REQUIRED_PHASE_4D4_COLUMNS: ReadonlyArray<{ table: string; column: string }> = [
  { table: 'saved_reports', column: 'report_type' },
  { table: 'saved_reports', column: 'description' },
  { table: 'saved_reports', column: 'is_favorite' },
  { table: 'saved_reports', column: 'updated_at' },
  { table: 'report_executions', column: 'artifact_expires_at' },
  { table: 'report_executions', column: 'recipients_snapshot_json' },
  { table: 'report_executions', column: 'idempotency_key' },
  { table: 'report_schedules', column: 'locked_until' },
  { table: 'report_schedules', column: 'consecutive_failures' },
];

export const REQUIRED_PHASE_4D4_POST_DEPLOY_SYNC_COLUMNS: ReadonlyArray<{
  table: string;
  column: string;
}> = [
  { table: 'audit_logs', column: 'actor_name' },
  { table: 'audit_logs', column: 'action_category' },
  { table: 'audit_logs', column: 'description' },
  { table: 'audit_logs', column: 'old_values' },
  { table: 'audit_logs', column: 'new_values' },
  { table: 'audit_logs', column: 'request_id' },
  { table: 'audit_logs', column: 'source' },
  { table: 'audit_logs', column: 'ip_address' },
  { table: 'audit_logs', column: 'user_agent' },
  { table: 'audit_logs', column: 'status' },
  { table: 'audit_logs', column: 'idempotency_key' },
];

export const REQUIRED_STOCK_TRANSFER_FOREIGN_KEYS = [
  'stock_transfer_items_organization_id_organizations_id_fk',
  'stock_transfer_items_stock_transfer_id_stock_transfers_id_fk',
  'stock_transfer_items_product_id_products_id_fk',
  'stock_transfers_organization_id_organizations_id_fk',
  'stock_transfers_from_warehouse_id_warehouses_id_fk',
  'stock_transfers_to_warehouse_id_warehouses_id_fk',
] as const;

export const REQUIRED_PHASE_4C31_FOREIGN_KEYS = [
  'employees_shift_id_shifts_id_fk',
] as const;

export const REQUIRED_PHASE_4D4_FOREIGN_KEYS = [
  'report_schedules_organization_id_organizations_id_fk',
  'report_schedules_saved_report_id_saved_reports_id_fk',
  'report_schedules_created_by_user_id_users_id_fk',
  'report_executions_organization_id_organizations_id_fk',
  'report_executions_schedule_id_report_schedules_id_fk',
  'report_executions_saved_report_id_saved_reports_id_fk',
  'report_executions_triggered_by_user_id_users_id_fk',
] as const;

export const REQUIRED_PHASE_5A1_FOREIGN_KEYS = [
  'idempotency_keys_org_fk',
  'acct_del_req_target_user_fk',
  'acct_del_req_target_org_fk',
  'acct_del_req_transfer_user_fk',
  'acct_del_req_reviewed_by_fk',
  'acct_del_req_executed_by_fk',
] as const;

export const ALL_REQUIRED_FOREIGN_KEYS = [
  ...REQUIRED_STOCK_TRANSFER_FOREIGN_KEYS,
  ...REQUIRED_PHASE_4C31_FOREIGN_KEYS,
  ...REQUIRED_PHASE_4D4_FOREIGN_KEYS,
  ...REQUIRED_PHASE_5A1_FOREIGN_KEYS,
] as const;

export const REQUIRED_STOCK_TRANSFER_INDEXES = [
  'stock_transfer_items_org_idx',
  'stock_transfer_items_transfer_idx',
  'stock_transfer_items_product_idx',
  'stock_transfers_org_number_uidx',
  'stock_transfers_org_idx',
  'stock_transfers_from_wh_idx',
  'stock_transfers_to_wh_idx',
  'stock_transfers_status_idx',
] as const;

export const REQUIRED_PHASE_4C31_INDEXES = [
  'employees_shift_idx',
  'attendance_org_emp_date_uidx',
] as const;

export const REQUIRED_PHASE_4D4_INDEXES = [
  'saved_reports_org_type_idx',
  'report_schedules_org_idx',
  'report_schedules_org_status_next_idx',
  'report_schedules_status_next_idx',
  'report_executions_org_idx',
  'report_executions_schedule_idx',
  'report_executions_org_started_idx',
  'report_executions_org_idemp_uidx',
] as const;

export const REQUIRED_PHASE_5A1_INDEXES = [
  'rate_limit_buckets_expires_at_idx',
  'rate_limit_buckets_scope_idx',
  'idempotency_keys_scope_key_uidx',
  'idempotency_keys_expires_at_idx',
  'idempotency_keys_status_lock_idx',
  'account_deletion_requests_req_id_uidx',
  'account_deletion_requests_user_status_idx',
  'account_deletion_requests_org_status_idx',
  'account_deletion_requests_status_created_idx',
] as const;

export const REQUIRED_PHASE_4D4_POST_DEPLOY_SYNC_INDEXES = [
  'audit_logs_org_action_idx',
  'audit_logs_org_entity_idx',
  'audit_logs_org_category_idx',
  'audit_logs_org_idempotency_uidx',
] as const;

export const ALL_REQUIRED_INDEXES = [
  ...REQUIRED_STOCK_TRANSFER_INDEXES,
  ...REQUIRED_PHASE_4C31_INDEXES,
  ...REQUIRED_PHASE_4D4_INDEXES,
  ...REQUIRED_PHASE_5A1_INDEXES,
  ...REQUIRED_PHASE_4D4_POST_DEPLOY_SYNC_INDEXES,
] as const;

export interface MigrationSafetyCheckResult {
  tag: string;
  safe: boolean;
  violations: string[];
}

export interface PreMigrationReadinessReport {
  ready: boolean;
  expectedMigrations: ExpectedMigrationRecord[];
  appliedMigrations: ExpectedMigrationRecord[];
  pendingMigrations: ExpectedMigrationRecord[];
  safetyChecks: MigrationSafetyCheckResult[];
  verifiedPrerequisiteTables: string[];
}

export interface MigrationVerificationReport {
  verifiedMigrations: Array<{
    idx: number;
    tag: string;
    when: number;
    hash: string;
  }>;
  verifiedTables: string[];
  verifiedColumns: string[];
  verifiedForeignKeys: string[];
  verifiedIndexes: string[];
}

const DESTRUCTIVE_SQL_RULES: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  { label: 'DROP TABLE', pattern: /\bDROP\s+TABLE\b/i },
  { label: 'DROP SCHEMA', pattern: /\bDROP\s+SCHEMA\b/i },
  { label: 'DROP DATABASE', pattern: /\bDROP\s+DATABASE\b/i },
  { label: 'TRUNCATE', pattern: /\bTRUNCATE\s+(?:TABLE\s+)?["`\w]/i },
  { label: 'DROP COLUMN', pattern: /\bDROP\s+COLUMN\b/i },
  { label: 'DROP CONSTRAINT', pattern: /\bDROP\s+CONSTRAINT\b/i },
  { label: 'DROP INDEX', pattern: /\bDROP\s+INDEX\b/i },
  { label: 'ALTER COLUMN', pattern: /\bALTER\s+COLUMN\b/i },
];

const NON_ADDITIVE_DML_DDL_RULES: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  ...DESTRUCTIVE_SQL_RULES,
  { label: 'DELETE FROM', pattern: /\bDELETE\s+FROM\b/i },
  { label: 'UPDATE TABLE', pattern: /\bUPDATE\s+(?:"[\w]+"|\w+)\s+SET\b/i },
  { label: 'RENAME', pattern: /\bRENAME\s+(?:TO|COLUMN|TABLE)\b/i },
];

const POSITIVE_ADDITIVE_STATEMENT_ALLOWLIST: ReadonlyArray<{ label: string; pattern: RegExp }> = [
  {
    label: 'ALTER TABLE ADD COLUMN IF NOT EXISTS',
    pattern:
      /^ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:"[a-zA-Z0-9_]+"|[a-zA-Z0-9_]+)\s+ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+"[a-zA-Z0-9_]+"\s+[\s\S]+;\s*$/i,
  },
  {
    label: 'CREATE [UNIQUE] INDEX IF NOT EXISTS',
    pattern:
      /^CREATE\s+(?:UNIQUE\s+)?INDEX\s+IF\s+NOT\s+EXISTS\s+"[a-zA-Z0-9_]+"\s+ON\s+(?:"[a-zA-Z0-9_]+"|[a-zA-Z0-9_]+)\s+[\s\S]+;\s*$/i,
  },
  {
    label: 'CREATE TABLE IF NOT EXISTS',
    pattern: /^CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+"[a-zA-Z0-9_]+"\s*\([\s\S]+\)\s*;\s*$/i,
  },
  {
    label: 'DO $$ duplicate_object-guarded ADD CONSTRAINT FOREIGN KEY',
    pattern:
      /^DO\s+\$\$\s*BEGIN\s+ALTER\s+TABLE\s+"[a-zA-Z0-9_]+"\s+ADD\s+CONSTRAINT\s+"[a-zA-Z0-9_]+"\s+FOREIGN\s+KEY\s*\([^)]+\)\s*REFERENCES\s+[\s\S]+;\s*EXCEPTION\s+WHEN\s+duplicate_object\s+THEN\s+null;\s*END\s+\$\$\s*;\s*$/i,
  },
];

export const KNOWN_MIGRATION_0004_TAG = '0004_phase4d4_reporting_and_schedules' as const;
export const KNOWN_MIGRATION_0004_CURRENT_REPO_HASH =
  '47021d7f9cefab352a33421fb73d40e6e14596b6e3c23625ff8336728a522072' as const;
export const KNOWN_MIGRATION_0004_PRODUCTION_RECORDED_HASH =
  '06a132670183d60d64b5db751cb2b06c824e0b2b3b50af43d0e3f58fe9a3dc3a' as const;

export const KNOWN_MIGRATION_0005_TAG = '0005_phase5a1_hardening' as const;
export const KNOWN_MIGRATION_0006_TAG = '0006_phase4d4_post_deploy_sync' as const;
export const KNOWN_MIGRATION_0006_IDX = 6 as const;
export const KNOWN_MIGRATION_0006_WHEN = 1796805130411 as const;

export const IMMUTABLE_PRE_0006_JOURNAL_ENTRIES: ReadonlyArray<JournalEntry> = [
  {
    idx: 0,
    version: '7',
    when: 1794581005194,
    tag: '0000_violet_venus',
    breakpoints: true,
  },
  {
    idx: 1,
    version: '7',
    when: 1796320053374,
    tag: '0001_fantastic_thor_girl',
    breakpoints: true,
  },
  {
    idx: 2,
    version: '7',
    when: 1796459530411,
    tag: '0002_stock_transfers',
    breakpoints: true,
  },
  {
    idx: 3,
    version: '7',
    when: 1796545930411,
    tag: '0003_attendance_shift_uniqueness',
    breakpoints: true,
  },
  {
    idx: 4,
    version: '7',
    when: 1796632330411,
    tag: '0004_phase4d4_reporting_and_schedules',
    breakpoints: true,
  },
  {
    idx: 5,
    version: '7',
    when: 1796718730411,
    tag: '0005_phase5a1_hardening',
    breakpoints: true,
  },
];

export interface HistoricalMigrationVerificationResult {
  matchesTargetHash: boolean;
  computedHash: string;
  targetHash: string;
  byteLength: number;
  rawBuffer: Buffer;
  safe: boolean;
  safetyViolations: string[];
}

/**
 * Enforces a strict positive allowlist and negative destructive/DML denylist on an array of SQL statements.
 * Every statement must match an approved idempotent additive DDL pattern.
 */
export function verifyAdditiveOnlyStatements(
  statements: string[],
  tag: string = KNOWN_MIGRATION_0006_TAG
): { safe: boolean; violations: string[] } {
  const violations: string[] = [];

  for (const rawStmt of statements) {
    const stmt = rawStmt
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .replace(/--[^\n]*/g, '')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .trim();

    if (!stmt) continue;

    for (const rule of NON_ADDITIVE_DML_DDL_RULES) {
      if (rule.pattern.test(stmt)) {
        violations.push(
          `Forbidden destructive or modifying SQL (${rule.label}) in "${tag}": ${stmt.slice(0, 100)}`
        );
      }
    }

    const matchesPositiveAllowlist = POSITIVE_ADDITIVE_STATEMENT_ALLOWLIST.some((rule) =>
      rule.pattern.test(stmt)
    );
    if (!matchesPositiveAllowlist) {
      violations.push(
        `Statement in "${tag}" is not on the positive additive SQL allowlist: ${stmt.slice(0, 100)}`
      );
    }
  }

  return {
    safe: violations.length === 0,
    violations,
  };
}

/**
 * Strictly verifies whether a historical migration SQL file candidate recovered from Git history
 * matches the exact production-recorded SHA-256 hash byte-for-byte on its raw Buffer and contains
 * only safe, allowlisted additive SQL. Never guesses or reconstructs content.
 */
export function verifyHistoricalMigrationFileCandidate(
  candidateSqlContent: Buffer | string,
  targetProductionHash: string = KNOWN_MIGRATION_0004_PRODUCTION_RECORDED_HASH,
  tag: string = KNOWN_MIGRATION_0004_TAG
): HistoricalMigrationVerificationResult {
  const normalizedTarget = targetProductionHash.trim().toLowerCase();
  const rawBuffer = Buffer.isBuffer(candidateSqlContent)
    ? Buffer.from(candidateSqlContent)
    : Buffer.from(candidateSqlContent, 'utf8');
  const computedHash = crypto.createHash('sha256').update(rawBuffer).digest('hex');
  const textContent = rawBuffer.toString('utf8');
  const safety = inspectMigrationSafety(textContent, tag);
  const splitStmts = splitNormalizedMigrationStatements(textContent);
  const additiveCheck = verifyAdditiveOnlyStatements(splitStmts, tag);
  const allViolations = [...safety.violations, ...additiveCheck.violations];

  return {
    matchesTargetHash: computedHash === normalizedTarget,
    computedHash,
    targetHash: normalizedTarget,
    byteLength: rawBuffer.byteLength,
    rawBuffer,
    safe: allViolations.length === 0,
    safetyViolations: allViolations,
  };
}

/**
 * Normalizes line endings (`\r\n` and `\r` -> `\n`), splits by `--> statement-breakpoint`,
 * strips leading SQL comment headers, and trims each SQL statement.
 */
export function splitNormalizedMigrationStatements(sqlText: string): string[] {
  return sqlText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split(/-->\s*statement-breakpoint/i)
    .map((chunk) =>
      chunk
        .replace(/^(\s*--[^\n]*\n)+/g, '')
        .trim()
    )
    .filter((chunk) => chunk.length > 0);
}

interface ParsedCreateTableStatement {
  tableName: string;
  columns: Map<string, string>;
}

function parseCreateTableIfNotExists(stmt: string): ParsedCreateTableStatement | null {
  const match = stmt.match(
    /^CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+"([a-zA-Z0-9_]+)"\s*\(([\s\S]+)\)\s*;\s*$/i
  );
  if (!match) return null;

  const tableName = match[1];
  const body = match[2];
  const lines = body
    .split(/\n/)
    .map((line) => line.trim().replace(/,\s*$/, ''))
    .filter((line) => line.length > 0 && !line.startsWith('--'));

  const columns = new Map<string, string>();
  for (const line of lines) {
    const colMatch = line.match(/^"([a-zA-Z0-9_]+)"\s+([\s\S]+)$/);
    if (!colMatch) {
      return null;
    }
    const colName = colMatch[1];
    const colDef = `"${colName}" ${colMatch[2].replace(/\s+/g, ' ').trim()}`;
    columns.set(colName, colDef);
  }

  return { tableName, columns };
}

/**
 * Compares a verified historical migration SQL file against the current post-deployment SQL file
 * by Drizzle statement breakpoints (`--> statement-breakpoint`) after normalizing line endings (`CRLF`/`LF`):
 * - Never duplicates statements due to `CRLF` vs `LF` differences.
 * - Detects modified `CREATE TABLE IF NOT EXISTS` definitions: never copies a modified `CREATE TABLE`
 *   statement into migration 0006; instead extracts only newly added columns as
 *   `ALTER TABLE "<table>" ADD COLUMN IF NOT EXISTS ...` (deduplicated against standalone `ALTER TABLE` statements)
 *   and aborts if any historical column was removed or altered.
 * - Aborts if any historical statement was removed or altered incompatibly.
 * - Enforces the positive additive allowlist on all extracted 0006 statements.
 */
export function extractPostDeploymentAdditiveStatements(
  historicalOriginalSql: Buffer | string,
  currentModifiedSql: Buffer | string
): {
  originalStatementCount: number;
  currentStatementCount: number;
  addedStatements: string[];
  additiveMigrationSql: string;
} {
  const originalText = Buffer.isBuffer(historicalOriginalSql)
    ? historicalOriginalSql.toString('utf8')
    : historicalOriginalSql;
  const currentText = Buffer.isBuffer(currentModifiedSql)
    ? currentModifiedSql.toString('utf8')
    : currentModifiedSql;

  const originalStatements = splitNormalizedMigrationStatements(originalText);
  const currentStatements = splitNormalizedMigrationStatements(currentText);

  const originalSet = new Set(originalStatements);
  const currentSet = new Set(currentStatements);

  const originalCreateTables = new Map<string, ParsedCreateTableStatement>();
  for (const stmt of originalStatements) {
    const parsed = parseCreateTableIfNotExists(stmt);
    if (parsed) {
      originalCreateTables.set(parsed.tableName, parsed);
    }
  }

  const currentCreateTables = new Map<string, ParsedCreateTableStatement>();
  for (const stmt of currentStatements) {
    const parsed = parseCreateTableIfNotExists(stmt);
    if (parsed) {
      currentCreateTables.set(parsed.tableName, parsed);
    }
  }

  // Verify no historical statement was deleted or incompatibly modified
  for (const origStmt of originalStatements) {
    if (currentSet.has(origStmt)) continue;

    const origParsedTable = parseCreateTableIfNotExists(origStmt);
    if (origParsedTable && currentCreateTables.has(origParsedTable.tableName)) {
      const currParsedTable = currentCreateTables.get(origParsedTable.tableName)!;
      // Ensure every original column still exists with the exact same definition
      for (const [colName, origColDef] of origParsedTable.columns.entries()) {
        const currColDef = currParsedTable.columns.get(colName);
        if (!currColDef) {
          throw new Error(
            `[MIGRATION_RECOVERY_ABORTED] Modified CREATE TABLE "${origParsedTable.tableName}" removed historical column "${colName}".`
          );
        }
        if (currColDef !== origColDef) {
          throw new Error(
            `[MIGRATION_RECOVERY_ABORTED] Modified CREATE TABLE "${origParsedTable.tableName}" altered historical column "${colName}" (${origColDef} -> ${currColDef}).`
          );
        }
      }
      continue;
    }

    throw new Error(
      `[MIGRATION_RECOVERY_ABORTED] Historical statement from migration 0004 was removed or incompatibly modified: ${origStmt.slice(0, 120)}`
    );
  }

  const addedStatements: string[] = [];
  const addedSet = new Set<string>();
  const pushAdded = (stmt: string) => {
    const normalized = stmt.trim();
    if (!addedSet.has(normalized)) {
      addedSet.add(normalized);
      addedStatements.push(normalized);
    }
  };

  for (const currStmt of currentStatements) {
    if (originalSet.has(currStmt)) continue;

    const currParsedTable = parseCreateTableIfNotExists(currStmt);
    if (currParsedTable && originalCreateTables.has(currParsedTable.tableName)) {
      // Table already existed in historical 0004! Never copy the entire modified CREATE TABLE into 0006.
      // Instead, emit ALTER TABLE ADD COLUMN IF NOT EXISTS for any newly added columns in the CREATE TABLE block.
      const origParsedTable = originalCreateTables.get(currParsedTable.tableName)!;
      for (const [colName, currColDef] of currParsedTable.columns.entries()) {
        if (!origParsedTable.columns.has(colName)) {
          pushAdded(
            `ALTER TABLE "${currParsedTable.tableName}" ADD COLUMN IF NOT EXISTS ${currColDef};`
          );
        }
      }
      continue;
    }

    pushAdded(currStmt);
  }

  const allowlistCheck = verifyAdditiveOnlyStatements(addedStatements, KNOWN_MIGRATION_0006_TAG);
  if (!allowlistCheck.safe) {
    throw new Error(
      `[MIGRATION_RECOVERY_ABORTED] Extracted post-deployment SQL failed additive allowlist: ${allowlistCheck.violations.join(' ')}`
    );
  }

  const additiveMigrationSql =
    addedStatements.length > 0
      ? `${addedStatements.join('\n--> statement-breakpoint\n')}\n`
      : '';

  return {
    originalStatementCount: originalStatements.length,
    currentStatementCount: currentStatements.length,
    addedStatements,
    additiveMigrationSql,
  };
}

export interface Migration0004RecoveryExecutionResult {
  restored0004Hash: string;
  previous0004Hash: string;
  addedStatementsCount: number;
  created0006Tag: string | null;
  created0006Hash: string | null;
  journalEntriesCount: number;
  alreadyRecovered: boolean;
}

function assertImmutableJournalEntries0000To0005(entries: JournalEntry[]): void {
  if (!Array.isArray(entries) || entries.length < IMMUTABLE_PRE_0006_JOURNAL_ENTRIES.length) {
    throw new Error(
      `[MIGRATION_RECOVERY_ABORTED] Drizzle journal must contain at least the 6 immutable entries 0000–0005 (found ${entries?.length ?? 0}).`
    );
  }

  for (let i = 0; i < IMMUTABLE_PRE_0006_JOURNAL_ENTRIES.length; i++) {
    const actual = entries[i];
    const expected = IMMUTABLE_PRE_0006_JOURNAL_ENTRIES[i];
    if (
      !actual ||
      actual.idx !== expected.idx ||
      actual.tag !== expected.tag ||
      Number(actual.when) !== expected.when ||
      actual.version !== expected.version ||
      actual.breakpoints !== expected.breakpoints
    ) {
      throw new Error(
        `[MIGRATION_RECOVERY_ABORTED] Immutable journal entry at index ${i} was modified or does not match expected production record (${expected.tag}, when=${expected.when}).`
      );
    }
  }
}

/**
 * Atomically executes Phase 5E.2 migration 0004 restoration and additive 0006 split ONLY AFTER
 * verifying that `historical0004Sql` hashes byte-for-byte to the pinned production SHA-256
 * (`06a132670183d60d64b5db751cb2b06c824e0b2b3b50af43d0e3f58fe9a3dc3a`).
 *
 * Fail-closed guarantees:
 * - Rejects arbitrary `targetProductionHash` overrides unless `allowCustomTargetHashForUnitTestOnly: true` is explicitly set in isolated unit tests.
 * - Verifies raw Buffer SHA-256 and preserves original migration bytes.
 * - Rejects unknown current 0004 hash on disk or conflicting existing 0006 migration file/journal entry.
 * - Safely idempotent when re-run after a completed recovery.
 * - Enforces strict positive allowlist for additive SQL and handles modified CREATE TABLE blocks without duplicating CREATE TABLE into 0006.
 * - Preserves journal entries 0000–0005 byte-for-byte and requires 0006 at index 6 after 0005_phase5a1_hardening.
 * - Atomically rolls back all affected files (0004, 0006, _journal.json) byte-for-byte if any write or verification fails.
 * - Never connects to any database or modifies production migration records.
 */
export function applyVerifiedMigration0004Recovery(options: {
  historical0004Sql: Buffer | string;
  migrationsFolder?: string;
  targetProductionHash?: string;
  allowCustomTargetHashForUnitTestOnly?: boolean;
  expectedCurrent0004Hash?: string;
  migration0006Tag?: string;
  migration0006When?: number;
  simulateWriteFailureForTesting?: boolean;
}): Migration0004RecoveryExecutionResult {
  const migrationsFolder = options.migrationsFolder ?? path.resolve(process.cwd(), 'drizzle');
  const requestedTargetHash = (
    options.targetProductionHash ?? KNOWN_MIGRATION_0004_PRODUCTION_RECORDED_HASH
  )
    .trim()
    .toLowerCase();

  if (
    requestedTargetHash !== KNOWN_MIGRATION_0004_PRODUCTION_RECORDED_HASH &&
    !options.allowCustomTargetHashForUnitTestOnly
  ) {
    throw new Error(
      `[MIGRATION_RECOVERY_ABORTED] Arbitrary targetProductionHash override ("${requestedTargetHash}") is forbidden. Recovery is strictly pinned to production hash ${KNOWN_MIGRATION_0004_PRODUCTION_RECORDED_HASH}.`
    );
  }

  const targetHash = requestedTargetHash;
  const expectedCurrentHash = (
    options.expectedCurrent0004Hash ?? KNOWN_MIGRATION_0004_CURRENT_REPO_HASH
  )
    .trim()
    .toLowerCase();
  const tag0006 = options.migration0006Tag ?? KNOWN_MIGRATION_0006_TAG;
  const when0006 = options.migration0006When ?? KNOWN_MIGRATION_0006_WHEN;

  const candidateCheck = verifyHistoricalMigrationFileCandidate(
    options.historical0004Sql,
    targetHash,
    KNOWN_MIGRATION_0004_TAG
  );

  if (!candidateCheck.matchesTargetHash) {
    throw new Error(
      `[MIGRATION_RECOVERY_ABORTED] Candidate historical 0004 file hash mismatch: expected ${targetHash}, computed ${candidateCheck.computedHash}. Refusing to overwrite migration 0004.`
    );
  }
  if (!candidateCheck.safe) {
    throw new Error(
      `[MIGRATION_RECOVERY_ABORTED] Candidate historical 0004 file failed safety/allowlist check: ${candidateCheck.safetyViolations.join(' ')}`
    );
  }

  const file0004Path = path.join(migrationsFolder, `${KNOWN_MIGRATION_0004_TAG}.sql`);
  const file0006Path = path.join(migrationsFolder, `${tag0006}.sql`);
  const journalPath = path.join(migrationsFolder, 'meta', '_journal.json');

  if (!fs.existsSync(file0004Path) || !fs.existsSync(journalPath)) {
    throw new Error(
      `[MIGRATION_RECOVERY_ABORTED] Required migration files missing in ${migrationsFolder}.`
    );
  }

  const original0004Buf = fs.readFileSync(file0004Path);
  const originalJournalBuf = fs.readFileSync(journalPath);
  const original0006Buf = fs.existsSync(file0006Path) ? fs.readFileSync(file0006Path) : null;

  const currentDisk0004Hash = crypto.createHash('sha256').update(original0004Buf).digest('hex');
  const journal = JSON.parse(originalJournalBuf.toString('utf8')) as JournalFile;

  // Verify entries 0000–0005 match the immutable production sequence
  assertImmutableJournalEntries0000To0005(journal.entries);

  // Check if recovery was ALREADY completed (Idempotent Second Run)
  if (currentDisk0004Hash === targetHash) {
    if (!original0004Buf.equals(candidateCheck.rawBuffer)) {
      throw new Error(
        `[MIGRATION_RECOVERY_ABORTED] On-disk 0004 byte buffer differs from candidate buffer despite matching hash.`
      );
    }

    const entry0006 = journal.entries[KNOWN_MIGRATION_0006_IDX];
    if (
      journal.entries.length !== 7 ||
      !entry0006 ||
      entry0006.idx !== KNOWN_MIGRATION_0006_IDX ||
      entry0006.tag !== tag0006 ||
      !original0006Buf
    ) {
      throw new Error(
        `[MIGRATION_RECOVERY_ABORTED] Migration 0004 on disk already has recovered hash ${targetHash}, but migration ${tag0006} is missing or inconsistent in journal/disk.`
      );
    }

    const existing0006Text = original0006Buf.toString('utf8');
    const existing0006Stmts = splitNormalizedMigrationStatements(existing0006Text);
    const safety0006 = verifyAdditiveOnlyStatements(existing0006Stmts, tag0006);
    if (!safety0006.safe) {
      throw new Error(
        `[MIGRATION_RECOVERY_ABORTED] Existing ${tag0006} failed additive safety check: ${safety0006.violations.join(' ')}`
      );
    }

    const verifiedExpected = loadExpectedMigrations(migrationsFolder);
    const existing0006Hash = crypto.createHash('sha256').update(original0006Buf).digest('hex');

    return {
      restored0004Hash: currentDisk0004Hash,
      previous0004Hash: currentDisk0004Hash,
      addedStatementsCount: existing0006Stmts.length,
      created0006Tag: tag0006,
      created0006Hash: existing0006Hash,
      journalEntriesCount: verifiedExpected.length,
      alreadyRecovered: true,
    };
  }

  // First recovery run: must start from expectedCurrentHash (47021d...) and must NOT have a conflicting 0006
  if (currentDisk0004Hash !== expectedCurrentHash) {
    throw new Error(
      `[MIGRATION_RECOVERY_ABORTED] Unknown current migration 0004 hash on disk: found ${currentDisk0004Hash}, expected ${expectedCurrentHash}.`
    );
  }

  if (original0006Buf !== null || journal.entries.length !== 6) {
    throw new Error(
      `[MIGRATION_RECOVERY_ABORTED] Conflicting existing migration ${tag0006} file or extra journal entry detected prior to recovery.`
    );
  }

  const precedingEntry = journal.entries[journal.entries.length - 1];
  if (
    !precedingEntry ||
    precedingEntry.idx !== 5 ||
    precedingEntry.tag !== KNOWN_MIGRATION_0005_TAG
  ) {
    throw new Error(
      `[MIGRATION_RECOVERY_ABORTED] Expected preceding migration at idx=5 to be "${KNOWN_MIGRATION_0005_TAG}", found "${precedingEntry?.tag ?? 'none'}" (idx=${precedingEntry?.idx ?? 'none'}).`
    );
  }

  const diff = extractPostDeploymentAdditiveStatements(
    candidateCheck.rawBuffer,
    original0004Buf
  );

  if (diff.addedStatements.length === 0) {
    throw new Error(
      `[MIGRATION_RECOVERY_ABORTED] Zero post-deployment additive statements found between historical (${targetHash}) and current (${currentDisk0004Hash}) migration 0004.`
    );
  }

  const safety0006 = inspectMigrationSafety(diff.additiveMigrationSql, tag0006);
  const allowlist0006 = verifyAdditiveOnlyStatements(diff.addedStatements, tag0006);
  if (!safety0006.safe || !allowlist0006.safe) {
    throw new Error(
      `[MIGRATION_RECOVERY_ABORTED] Extracted post-deployment statements for ${tag0006} failed safety check: ${[
        ...safety0006.violations,
        ...allowlist0006.violations,
      ].join(' ')}`
    );
  }

  const snapshotEntries0to5 = JSON.stringify(journal.entries.slice(0, 6));

  // Atomic file write & verification block with byte-for-byte rollback on any error
  try {
    // 1. Write verified historical 0004 raw Buffer byte-for-byte
    fs.writeFileSync(file0004Path, candidateCheck.rawBuffer);
    const written0004Buf = fs.readFileSync(file0004Path);
    const verifiedOnDiskHash = crypto.createHash('sha256').update(written0004Buf).digest('hex');

    if (verifiedOnDiskHash !== targetHash || !written0004Buf.equals(candidateCheck.rawBuffer)) {
      throw new Error(
        `[MIGRATION_RECOVERY_ABORTED] On-disk raw Buffer verification failed after writing 0004 (${verifiedOnDiskHash} !== ${targetHash}).`
      );
    }

    // 2. Write additive migration 0006
    const header0006 = [
      '-- NEXORA BUSINESS AI — PHASE 5E: POST-DEPLOYMENT ADDITIVE SYNC FOR PHASE 4D-4',
      '-- Contains strictly additive statements separated from 0004_phase4d4_reporting_and_schedules.sql',
      '-- after restoring immutable production-recorded 0004.',
      '',
    ].join('\n');
    const full0006Sql = `${header0006}\n${diff.additiveMigrationSql}`;
    const full0006Buf = Buffer.from(full0006Sql, 'utf8');
    fs.writeFileSync(file0006Path, full0006Buf);

    if (options.simulateWriteFailureForTesting) {
      throw new Error(
        '[MIGRATION_RECOVERY_ABORTED] Simulated mid-recovery write/verification failure for atomic rollback test.'
      );
    }

    const written0006Buf = fs.readFileSync(file0006Path);
    const created0006Hash = crypto.createHash('sha256').update(written0006Buf).digest('hex');

    // 3. Append sequential journal entry at index 6 while keeping 0000–0005 untouched
    const nextIdx = precedingEntry.idx + 1;
    if (nextIdx !== KNOWN_MIGRATION_0006_IDX) {
      throw new Error(
        `[MIGRATION_RECOVERY_ABORTED] Expected migration 0006 to receive sequential index ${KNOWN_MIGRATION_0006_IDX}, got ${nextIdx}.`
      );
    }
    if (when0006 <= precedingEntry.when) {
      throw new Error(
        `[MIGRATION_RECOVERY_ABORTED] Migration 0006 timestamp (${when0006}) must be strictly greater than preceding migration 0005 timestamp (${precedingEntry.when}).`
      );
    }

    const updatedJournal: JournalFile = {
      ...journal,
      entries: [
        ...journal.entries,
        {
          idx: KNOWN_MIGRATION_0006_IDX,
          version: '7',
          when: when0006,
          tag: tag0006,
          breakpoints: true,
        },
      ],
    };

    assertImmutableJournalEntries0000To0005(updatedJournal.entries);
    if (JSON.stringify(updatedJournal.entries.slice(0, 6)) !== snapshotEntries0to5) {
      throw new Error(
        '[MIGRATION_RECOVERY_ABORTED] Journal entries 0000–0005 mutated during recovery.'
      );
    }

    fs.writeFileSync(journalPath, `${JSON.stringify(updatedJournal, null, 2)}\n`, 'utf8');

    // 4. Verify complete sequential journal integrity after recovery
    const postRecoveryExpected = loadExpectedMigrations(migrationsFolder);

    return {
      restored0004Hash: verifiedOnDiskHash,
      previous0004Hash: currentDisk0004Hash,
      addedStatementsCount: diff.addedStatements.length,
      created0006Tag: tag0006,
      created0006Hash,
      journalEntriesCount: postRecoveryExpected.length,
      alreadyRecovered: false,
    };
  } catch (err) {
    // Atomic rollback: restore every file byte-for-byte
    fs.writeFileSync(file0004Path, original0004Buf);
    fs.writeFileSync(journalPath, originalJournalBuf);
    if (original0006Buf === null) {
      if (fs.existsSync(file0006Path)) {
        fs.rmSync(file0006Path, { force: true });
      }
    } else {
      fs.writeFileSync(file0006Path, original0006Buf);
    }
    throw err;
  }
}

export interface MigrationHashMismatchDiagnosis {
  tag: string;
  repositoryFileHash: string;
  databaseRecordedHash: string;
  isKnown0004PostDeployEditDrift: boolean;
  rootCause: string;
  recoverySteps: string[];
}

/**
 * Produces structured, non-destructive recovery steps when `verifyPreMigrationReadiness` or
 * `verifyProductionMigrations` detects a hash mismatch between the repository SQL file and
 * `drizzle.__drizzle_migrations` in production.
 */
export function diagnoseMigrationHashMismatch(
  tag: string,
  repositoryFileHash: string,
  databaseRecordedHash: string
): MigrationHashMismatchDiagnosis {
  const repoHash = repositoryFileHash.trim().toLowerCase();
  const dbHash = databaseRecordedHash.trim().toLowerCase();
  const isKnown0004 =
    tag === KNOWN_MIGRATION_0004_TAG &&
    ((repoHash === KNOWN_MIGRATION_0004_CURRENT_REPO_HASH &&
      dbHash === KNOWN_MIGRATION_0004_PRODUCTION_RECORDED_HASH) ||
      (repoHash === KNOWN_MIGRATION_0004_PRODUCTION_RECORDED_HASH &&
        dbHash === KNOWN_MIGRATION_0004_CURRENT_REPO_HASH));

  return {
    tag,
    repositoryFileHash: repoHash,
    databaseRecordedHash: dbHash,
    isKnown0004PostDeployEditDrift: isKnown0004,
    rootCause: isKnown0004
      ? `Migration "${tag}" was modified in-place after its initial version (${dbHash}) was already applied and recorded in production drizzle.__drizzle_migrations. The current repository file hashes to ${repoHash}.`
      : `Migration "${tag}" in repository (${repoHash}) does not match the immutable hash recorded in drizzle.__drizzle_migrations (${dbHash}).`,
    recoverySteps: [
      `1. In a full Git clone with commit history, locate the exact historical commit where drizzle/${tag}.sql hashes to ${dbHash}: git log --all --full-history --format="%H" -- drizzle/${tag}.sql | while read c; do h=$(git show "$c:drizzle/${tag}.sql" | sha256sum | awk '{print $1}'); if [ "$h" = "${dbHash}" ]; then echo "MATCH: $c"; fi; done`,
      `2. Restore that exact historical blob byte-for-byte into drizzle/${tag}.sql and verify with verifyHistoricalMigrationFileCandidate() that its SHA-256 equals ${dbHash}.`,
      `3. Use extractPostDeploymentAdditiveStatements() to isolate any SQL statements present in ${repoHash} that were added after ${dbHash}, and place them in a new sequential additive migration (drizzle/0006_phase4d4_post_deploy_sync.sql) registered in drizzle/meta/_journal.json.`,
      `4. Do NOT delete or update rows in drizzle.__drizzle_migrations, and do NOT weaken verifyPreMigrationReadiness.`,
    ],
  };
}

/**
 * Inspects a migration SQL payload for forbidden destructive DDL/DML statements
 * that could drop or wipe production tables or columns.
 */
export function inspectMigrationSafety(sqlContent: string, tag: string): MigrationSafetyCheckResult {
  const withoutLineComments = sqlContent.replace(/--[^\n]*/g, '');
  const withoutBlockComments = withoutLineComments.replace(/\/\*[\s\S]*?\*\//g, '');
  const violations: string[] = [];

  for (const rule of DESTRUCTIVE_SQL_RULES) {
    if (rule.pattern.test(withoutBlockComments)) {
      violations.push(`Forbidden destructive SQL detected (${rule.label}) in migration "${tag}".`);
    }
  }

  return {
    tag,
    safe: violations.length === 0,
    violations,
  };
}

/**
 * Reads drizzle/meta/_journal.json and computes the exact SHA-256 hash of each
 * referenced SQL file using the same algorithm as drizzle-orm/migrator.js.
 */
export function loadExpectedMigrations(
  migrationsFolder: string = path.resolve(process.cwd(), 'drizzle')
): ExpectedMigrationRecord[] {
  const journalPath = path.join(migrationsFolder, 'meta', '_journal.json');
  if (!fs.existsSync(journalPath)) {
    throw new Error(`[MIGRATION_VERIFY_FAILED] Drizzle journal not found at ${journalPath}.`);
  }

  const journalRaw = fs.readFileSync(journalPath, 'utf8');
  const journal = JSON.parse(journalRaw) as JournalFile;

  if (!journal || !Array.isArray(journal.entries) || journal.entries.length === 0) {
    throw new Error('[MIGRATION_VERIFY_FAILED] Drizzle journal contains no migration entries.');
  }

  const expected: ExpectedMigrationRecord[] = [];
  let prevWhen = -1;

  for (let i = 0; i < journal.entries.length; i++) {
    const entry = journal.entries[i];
    if (entry.idx !== i) {
      throw new Error(
        `[MIGRATION_VERIFY_FAILED] Non-sequential journal index at position ${i}: found idx=${entry.idx} (tag=${entry.tag}).`
      );
    }

    const whenVal = Number(entry.when);
    if (!Number.isFinite(whenVal) || whenVal <= prevWhen) {
      throw new Error(
        `[MIGRATION_VERIFY_FAILED] Non-monotonic journal timestamp for "${entry.tag}": when=${entry.when} must exceed previous when=${prevWhen}.`
      );
    }
    prevWhen = whenVal;

    const sqlFilePath = path.join(migrationsFolder, `${entry.tag}.sql`);
    if (!fs.existsSync(sqlFilePath)) {
      throw new Error(
        `[MIGRATION_VERIFY_FAILED] Migration SQL file missing for journal entry "${entry.tag}".`
      );
    }

    const sqlContent = fs
      .readFileSync(sqlFilePath, 'utf8')
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n');
    const hash = crypto.createHash('sha256').update(sqlContent).digest('hex');

    expected.push({
      idx: entry.idx,
      tag: entry.tag,
      when: whenVal,
      hash,
    });
  }

  const requiredTags = [
    '0002_stock_transfers',
    '0003_attendance_shift_uniqueness',
    '0004_phase4d4_reporting_and_schedules',
    '0005_phase5a1_hardening',
    KNOWN_MIGRATION_0006_TAG,
  ];

  for (const requiredTag of requiredTags) {
    if (!expected.some((m) => m.tag === requiredTag)) {
      throw new Error(
        `[MIGRATION_VERIFY_FAILED] Required migration "${requiredTag}" is missing from drizzle/meta/_journal.json.`
      );
    }
  }

  return expected;
}

/**
 * Performs read-only pre-migration safety and readiness checks against the target
 * PostgreSQL database BEFORE running `npm run db:migrate`:
 * 1) Validates local journal ordering, monotonic timestamps, and SHA-256 checksums.
 * 2) Scans all migration SQL files for forbidden destructive statements.
 * 3) Checks already-applied migrations in drizzle.__drizzle_migrations for hash drift.
 * 4) Verifies prerequisite core tables exist before applying Phase 4D-4 reporting migration.
 * 5) Identifies exact pending migrations without mutating any data.
 */
export async function verifyPreMigrationReadiness(
  queryExecutor: SqlQueryExecutor,
  options?: { migrationsFolder?: string }
): Promise<PreMigrationReadinessReport> {
  const migrationsFolder = options?.migrationsFolder ?? path.resolve(process.cwd(), 'drizzle');
  const expectedMigrations = loadExpectedMigrations(migrationsFolder);

  const safetyChecks: MigrationSafetyCheckResult[] = [];
  for (const m of expectedMigrations) {
    const sqlContent = fs.readFileSync(path.join(migrationsFolder, `${m.tag}.sql`), 'utf8');
    const result = inspectMigrationSafety(sqlContent, m.tag);
    safetyChecks.push(result);
    if (!result.safe) {
      throw new Error(`[PRE_MIGRATION_FAILED] ${result.violations.join(' ')}`);
    }
  }

  // Check whether drizzle.__drizzle_migrations exists yet (read-only)
  const journalTableCheck = await queryExecutor(
    "SELECT to_regclass('drizzle.__drizzle_migrations') AS mig_table"
  );
  const hasMigrationsTable = Boolean(journalTableCheck?.rows?.[0]?.mig_table);

  let appliedRows: AppliedMigrationRow[] = [];
  if (hasMigrationsTable) {
    const appliedResult = await queryExecutor(
      'SELECT id, hash, created_at FROM drizzle.__drizzle_migrations ORDER BY created_at ASC, id ASC'
    );
    appliedRows = Array.isArray(appliedResult?.rows) ? appliedResult.rows : [];
  }

  const appliedMigrations: ExpectedMigrationRecord[] = [];
  const pendingMigrations: ExpectedMigrationRecord[] = [];

  for (const expected of expectedMigrations) {
    const matchingByTimestamp = appliedRows.filter(
      (row) => Number(row.created_at) === expected.when
    );

    if (matchingByTimestamp.length === 0) {
      pendingMigrations.push(expected);
      continue;
    }

    const exactHashMatch = matchingByTimestamp.find((row) => row.hash === expected.hash);
    if (!exactHashMatch) {
      const actualHashes = matchingByTimestamp.map((r) => r.hash).join(', ');
      throw new Error(
        `[PRE_MIGRATION_FAILED] Already-applied migration "${expected.tag}" (created_at=${expected.when}) hash mismatch: expected ${expected.hash}, found ${actualHashes}.`
      );
    }
    appliedMigrations.push(expected);
  }

  // If 0004 is pending on an existing database (where 0000 was already applied), verify prerequisite tables exist
  const verifiedPrerequisiteTables: string[] = [];
  const is0000Applied = appliedMigrations.some((m) => m.idx === 0);
  if (is0000Applied) {
    const prereqResult = await queryExecutor(`
      SELECT
        to_regclass('public.organizations') AS organizations,
        to_regclass('public.users') AS users,
        to_regclass('public.saved_reports') AS saved_reports
    `);
    const prereqRow = prereqResult?.rows?.[0] ?? {};
    for (const tbl of REQUIRED_PREREQUISITE_TABLES_FOR_4D4) {
      const shortName = tbl.replace(/^public\./, '');
      if (!prereqRow[shortName]) {
        throw new Error(
          `[PRE_MIGRATION_FAILED] Prerequisite table '${tbl}' is missing before applying pending migrations.`
        );
      }
      verifiedPrerequisiteTables.push(tbl);
    }
  }

  return {
    ready: true,
    expectedMigrations,
    appliedMigrations,
    pendingMigrations,
    safetyChecks,
    verifiedPrerequisiteTables,
  };
}

/**
 * Verifies that all expected migrations from drizzle/meta/_journal.json are present in
 * drizzle.__drizzle_migrations with matching created_at and SHA-256 hash, and asserts
 * that all required tables, columns, foreign keys, and indexes (including Phase 4D-4
 * reporting & schedule tables) exist in the target PostgreSQL database.
 */
export async function verifyProductionMigrations(
  queryExecutor: SqlQueryExecutor,
  options?: { migrationsFolder?: string }
): Promise<MigrationVerificationReport> {
  const expectedMigrations = loadExpectedMigrations(options?.migrationsFolder);

  // 1. Query drizzle.__drizzle_migrations
  const appliedResult = await queryExecutor(
    'SELECT id, hash, created_at FROM drizzle.__drizzle_migrations ORDER BY created_at ASC, id ASC'
  );
  const appliedRows: AppliedMigrationRow[] = Array.isArray(appliedResult?.rows)
    ? appliedResult.rows
    : [];

  for (const expected of expectedMigrations) {
    const matchingByTimestamp = appliedRows.filter(
      (row) => Number(row.created_at) === expected.when
    );

    if (matchingByTimestamp.length === 0) {
      throw new Error(
        `[MIGRATION_VERIFY_FAILED] Expected migration "${expected.tag}" (idx=${expected.idx}, created_at=${expected.when}) is NOT applied in drizzle.__drizzle_migrations.`
      );
    }

    const exactHashMatch = matchingByTimestamp.find((row) => row.hash === expected.hash);
    if (!exactHashMatch) {
      const actualHashes = matchingByTimestamp.map((r) => r.hash).join(', ');
      throw new Error(
        `[MIGRATION_VERIFY_FAILED] Migration "${expected.tag}" (idx=${expected.idx}, created_at=${expected.when}) hash mismatch: expected ${expected.hash}, found ${actualHashes}.`
      );
    }
  }

  // 2. Verify required tables exist via to_regclass
  const tableCheckResult = await queryExecutor(`
    SELECT
      to_regclass('public.stock_transfers') AS stock_transfers,
      to_regclass('public.stock_transfer_items') AS stock_transfer_items,
      to_regclass('public.report_schedules') AS report_schedules,
      to_regclass('public.report_executions') AS report_executions,
      to_regclass('public.rate_limit_buckets') AS rate_limit_buckets,
      to_regclass('public.idempotency_keys') AS idempotency_keys,
      to_regclass('public.account_deletion_requests') AS account_deletion_requests
  `);
  const tableRow = tableCheckResult?.rows?.[0] ?? {};

  const requiredTableChecks: Array<{ key: string; fqName: string }> = [
    { key: 'stock_transfers', fqName: 'public.stock_transfers' },
    { key: 'stock_transfer_items', fqName: 'public.stock_transfer_items' },
    { key: 'report_schedules', fqName: 'public.report_schedules' },
    { key: 'report_executions', fqName: 'public.report_executions' },
    { key: 'rate_limit_buckets', fqName: 'public.rate_limit_buckets' },
    { key: 'idempotency_keys', fqName: 'public.idempotency_keys' },
    { key: 'account_deletion_requests', fqName: 'public.account_deletion_requests' },
  ];

  for (const check of requiredTableChecks) {
    if (!tableRow[check.key]) {
      throw new Error(
        `[MIGRATION_VERIFY_FAILED] Required table '${check.fqName}' is missing (to_regclass returned null).`
      );
    }
  }

  // 2b. Verify required additive columns exist across employees, saved_reports, report_schedules, report_executions, and audit_logs
  const columnCheckResult = await queryExecutor(`
    SELECT table_name, column_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name IN ('employees', 'saved_reports', 'report_schedules', 'report_executions', 'audit_logs')
  `);
  const foundColumnKeys = new Set(
    (columnCheckResult?.rows ?? []).map(
      (r: { table_name?: string; column_name: string }) =>
        r.table_name ? `${r.table_name}.${r.column_name}` : r.column_name
    )
  );

  const requiredColumnSpecs: Array<{ table: string; column: string }> = [
    { table: 'employees', column: 'shift_id' },
    ...REQUIRED_PHASE_4D4_COLUMNS,
    ...REQUIRED_PHASE_4D4_POST_DEPLOY_SYNC_COLUMNS,
  ];

  const missingColumns: string[] = [];
  for (const spec of requiredColumnSpecs) {
    const fq = `${spec.table}.${spec.column}`;
    if (!foundColumnKeys.has(fq)) {
      missingColumns.push(`public.${fq}`);
    }
  }

  if (missingColumns.length > 0) {
    throw new Error(
      `[MIGRATION_VERIFY_FAILED] Required column(s) missing: ${missingColumns.join(', ')}.`
    );
  }

  // 3. Verify all required foreign keys exist in public schema
  const fkListSql = ALL_REQUIRED_FOREIGN_KEYS.map((fk) => `'${fk}'`).join(', ');
  const fkResult = await queryExecutor(`
    SELECT c.conname AS constraint_name
    FROM pg_constraint c
    JOIN pg_namespace n ON n.oid = c.connamespace
    WHERE n.nspname = 'public'
      AND c.contype = 'f'
      AND c.conname IN (${fkListSql})
  `);
  const foundForeignKeys = new Set(
    (fkResult?.rows ?? []).map((r: { constraint_name: string }) => r.constraint_name)
  );
  const missingForeignKeys = ALL_REQUIRED_FOREIGN_KEYS.filter(
    (fk) => !foundForeignKeys.has(fk)
  );

  if (missingForeignKeys.length > 0) {
    throw new Error(
      `[MIGRATION_VERIFY_FAILED] Missing required foreign key constraint(s): ${missingForeignKeys.join(', ')}.`
    );
  }

  // 4. Verify all required indexes exist in public schema
  const idxListSql = ALL_REQUIRED_INDEXES.map((idx) => `'${idx}'`).join(', ');
  const idxResult = await queryExecutor(`
    SELECT indexname
    FROM pg_indexes
    WHERE schemaname = 'public'
      AND indexname IN (${idxListSql})
  `);
  const foundIndexes = new Set(
    (idxResult?.rows ?? []).map((r: { indexname: string }) => r.indexname)
  );
  const missingIndexes = ALL_REQUIRED_INDEXES.filter(
    (idx) => !foundIndexes.has(idx)
  );

  if (missingIndexes.length > 0) {
    throw new Error(
      `[MIGRATION_VERIFY_FAILED] Missing required index(es): ${missingIndexes.join(', ')}.`
    );
  }

  return {
    verifiedMigrations: expectedMigrations,
    verifiedTables: [...ALL_REQUIRED_TABLES],
    verifiedColumns: requiredColumnSpecs.map((s) => `public.${s.table}.${s.column}`),
    verifiedForeignKeys: [...ALL_REQUIRED_FOREIGN_KEYS],
    verifiedIndexes: [...ALL_REQUIRED_INDEXES],
  };
}

/**
 * Redacts any potential connection string or credential fragments from error messages.
 */
export function sanitizeVerificationError(err: unknown, rawDbUrl?: string): string {
  let message = err instanceof Error ? err.message : String(err);
  if (rawDbUrl && rawDbUrl.trim()) {
    message = message.split(rawDbUrl).join('[REDACTED_DATABASE_URL]');
    try {
      const parsed = new URL(rawDbUrl);
      if (parsed.password) {
        message = message.split(parsed.password).join('[REDACTED]');
      }
      if (parsed.hostname) {
        message = message.split(parsed.hostname).join('[REDACTED_HOST]');
      }
    } catch {
      // ignore URL parse failure during sanitization
    }
  }
  message = message.replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, '[REDACTED_DATABASE_URL]');
  return message;
}

export async function runProductionMigrationVerificationCli(
  argv: string[] = process.argv.slice(2)
): Promise<void> {
  const isPreMigrationMode = argv.includes('--pre-migration');
  const isLocalOnlyMode = argv.includes('--check-local');

  if (isLocalOnlyMode) {
    try {
      const migrationsFolder = path.resolve(process.cwd(), 'drizzle');
      const expected = loadExpectedMigrations(migrationsFolder);
      for (const m of expected) {
        const sqlContent = fs.readFileSync(path.join(migrationsFolder, `${m.tag}.sql`), 'utf8');
        const safety = inspectMigrationSafety(sqlContent, m.tag);
        if (!safety.safe) {
          throw new Error(`[MIGRATION_LOCAL_CHECK_FAILED] ${safety.violations.join(' ')}`);
        }
      }
      console.log(
        `[MIGRATION_LOCAL_CHECK_OK] Verified ${expected.length} sequential migrations (${expected
          .map((m) => `${m.tag}:${m.hash.slice(0, 12)}`)
          .join(', ')}) with zero destructive statements.`
      );
      return;
    } catch (err) {
      console.error(sanitizeVerificationError(err));
      process.exit(1);
    }
  }

  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl || typeof dbUrl !== 'string' || !dbUrl.trim()) {
    console.error(
      `[${isPreMigrationMode ? 'PRE_MIGRATION_FAILED' : 'MIGRATION_VERIFY_FAILED'}] DATABASE_URL environment variable is missing or empty.`
    );
    process.exit(1);
  }

  const sslEnabled = process.env.DB_SSL !== 'false';
  const client = new pg.Client({
    connectionString: dbUrl,
    ssl: sslEnabled ? { rejectUnauthorized: false } : false,
  });

  try {
    await client.connect();
    if (isPreMigrationMode) {
      const report = await verifyPreMigrationReadiness((sql) => client.query(sql));
      console.log(
        `[PRE_MIGRATION_OK] Ready to migrate. Applied: ${report.appliedMigrations.length} (${
          report.appliedMigrations.map((m) => m.tag).join(', ') || 'none'
        }); Pending: ${report.pendingMigrations.length} (${
          report.pendingMigrations.map((m) => m.tag).join(', ') || 'none'
        }); Destructive SQL checks passed for all ${report.safetyChecks.length} migrations.`
      );
    } else {
      const report = await verifyProductionMigrations((sql) => client.query(sql));
      console.log(
        `[MIGRATION_VERIFY_OK] Verified ${report.verifiedMigrations.length} applied journal migrations (${report.verifiedMigrations
          .map((m) => m.tag)
          .join(', ')}), tables (${report.verifiedTables.join(', ')}), ${
          report.verifiedColumns.length
        } columns, ${report.verifiedForeignKeys.length} foreign keys, and ${
          report.verifiedIndexes.length
        } indexes.`
      );
    }
  } catch (err) {
    console.error(sanitizeVerificationError(err, dbUrl));
    process.exit(1);
  } finally {
    try {
      await client.end();
    } catch {
      // ignore disconnect error on exit
    }
  }
}

const isDirectExecution =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  void runProductionMigrationVerificationCli();
}
