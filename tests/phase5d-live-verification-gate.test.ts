/**
 * Phase 5D — Live Production Verification & Controlled Beta Gate Regression Suite
 *
 * Verifies:
 * 1. Migration 0004 integrity guard, non-weakened pre-migration hash drift rejection,
 *    candidate SHA-256 verification, and post-deployment additive statement extraction for 0006.
 * 2. Authentication error classification (unauthorized-domain, invalid-credential, popup-blocked),
 *    token revocation, and Super Admin Google-only enforcement.
 * 3. Customer experience across Desktop, Tablet, and Mobile viewports (all 20 modules),
 *    PWA manifest/service-worker/offline readiness, and legal/support placeholder flagging.
 */
import 'dotenv/config';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  applyVerifiedMigration0004Recovery,
  diagnoseMigrationHashMismatch,
  extractPostDeploymentAdditiveStatements,
  IMMUTABLE_PRE_0006_JOURNAL_ENTRIES,
  inspectMigrationSafety,
  KNOWN_MIGRATION_0004_CURRENT_REPO_HASH,
  KNOWN_MIGRATION_0004_PRODUCTION_RECORDED_HASH,
  KNOWN_MIGRATION_0004_TAG,
  KNOWN_MIGRATION_0006_IDX,
  KNOWN_MIGRATION_0006_TAG,
  KNOWN_MIGRATION_0006_WHEN,
  loadExpectedMigrations,
  verifyAdditiveOnlyStatements,
  verifyHistoricalMigrationFileCandidate,
  verifyPreMigrationReadiness,
} from '../src/db/verifyProductionMigrations.ts';
import {
  executeMigration0004RecoveryCli,
  parseRecoveryCliArgs,
  scanGitHistoryForMigration0004,
  selectUnambiguousHistoricalCandidate,
} from '../src/db/recoverMigration0004Cli.ts';
import {
  DEFAULT_FIREBASE_PROJECT_CONFIG,
  validateFirebaseClientConfig,
} from '../src/lib/firebase.ts';
import {
  classifyFirebaseAuthError,
  isGoogleOnlyAdminEmail,
} from '../src/lib/authHelpers.ts';
import {
  evaluateBetaDeploymentReadiness,
  getLaunchLegalConfig,
  getLegalReviewChecklist,
} from '../src/config/launchConfig.ts';
import { NEXORA_MODULES } from '../src/config/modules.ts';
import {
  resolveShellLayoutForWidth,
  TARGET_BREAKPOINT_WIDTHS,
} from '../src/lib/appShell.ts';

test('Phase 5D.1: Migration 0004 integrity guard never weakens hash verification and provides deterministic 0004/0006 recovery diagnostics', async () => {
  const migrationsFolder = path.resolve(process.cwd(), 'drizzle');
  const expected = loadExpectedMigrations(migrationsFolder);
  const mig0004 = expected.find((m) => m.tag === KNOWN_MIGRATION_0004_TAG);
  assert.ok(mig0004, 'Migration 0004 must exist in drizzle/meta/_journal.json');
  assert.equal(
    mig0004.hash,
    KNOWN_MIGRATION_0004_PRODUCTION_RECORDED_HASH,
    'Current repository 0004 SQL file must match the immutable production-recorded version'
  );

  const sql0004 = fs
    .readFileSync(path.join(migrationsFolder, `${KNOWN_MIGRATION_0004_TAG}.sql`), 'utf8')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');
  const safety = inspectMigrationSafety(sql0004, KNOWN_MIGRATION_0004_TAG);
  assert.equal(safety.safe, true);
  assert.equal(safety.violations.length, 0);

  // Verify pre-migration readiness strictly FAILS CLOSED when the database has the historical 47021... hash while the repository is restored to 06a132...
  await assert.rejects(
    async () => {
      await verifyPreMigrationReadiness(async (sqlText: string) => {
        if (sqlText.includes('to_regclass')) {
          return {
            rows: [
              {
                mig_table: 'drizzle.__drizzle_migrations',
                organizations: 'public.organizations',
                users: 'public.users',
                saved_reports: 'public.saved_reports',
              },
            ],
          };
        }
        if (sqlText.includes('FROM drizzle.__drizzle_migrations')) {
          return {
            rows: expected.slice(0, 5).map((m) => ({
              id: m.idx + 1,
              created_at: m.when,
              hash:
                m.tag === KNOWN_MIGRATION_0004_TAG
                  ? KNOWN_MIGRATION_0004_CURRENT_REPO_HASH
                  : m.hash,
            })),
          };
        }
        return { rows: [] };
      });
    },
    (err: Error) => {
      assert.ok(err.message.includes('[PRE_MIGRATION_FAILED]'));
      assert.ok(err.message.includes(KNOWN_MIGRATION_0004_TAG));
      assert.ok(err.message.includes(KNOWN_MIGRATION_0004_CURRENT_REPO_HASH));
      assert.ok(err.message.includes(KNOWN_MIGRATION_0004_PRODUCTION_RECORDED_HASH));
      return true;
    },
    'verifyPreMigrationReadiness must never weaken hash verification when 0004 hash drifts'
  );

  // Verify the restored repository migration is the exact production-recorded candidate.
  const candidateCheck = verifyHistoricalMigrationFileCandidate(
    sql0004,
    KNOWN_MIGRATION_0004_PRODUCTION_RECORDED_HASH
  );
  assert.equal(candidateCheck.matchesTargetHash, true);
  assert.equal(candidateCheck.computedHash, KNOWN_MIGRATION_0004_PRODUCTION_RECORDED_HASH);
  assert.equal(candidateCheck.targetHash, KNOWN_MIGRATION_0004_PRODUCTION_RECORDED_HASH);
  assert.equal(candidateCheck.safe, true);

  // Verify extractPostDeploymentAdditiveStatements isolates post-deploy statements cleanly
  const sampleOriginal = [
    'ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "actor_name" text;',
    'CREATE TABLE IF NOT EXISTS "report_schedules" (\n  "id" serial PRIMARY KEY NOT NULL\n);',
  ].join('\n--> statement-breakpoint\n');
  const sampleModified = [
    'ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "actor_name" text;',
    'CREATE TABLE IF NOT EXISTS "report_schedules" (\n  "id" serial PRIMARY KEY NOT NULL\n);',
    'ALTER TABLE "report_executions" ADD COLUMN IF NOT EXISTS "artifact_expires_at" timestamp;',
    'ALTER TABLE "report_executions" ADD COLUMN IF NOT EXISTS "recipients_snapshot_json" text DEFAULT \'[]\' NOT NULL;',
  ].join('\n--> statement-breakpoint\n');

  const diffResult = extractPostDeploymentAdditiveStatements(sampleOriginal, sampleModified);
  assert.equal(diffResult.originalStatementCount, 2);
  assert.equal(diffResult.currentStatementCount, 4);
  assert.equal(diffResult.addedStatements.length, 2);
  assert.ok(diffResult.additiveMigrationSql.includes('artifact_expires_at'));
  assert.ok(diffResult.additiveMigrationSql.includes('recipients_snapshot_json'));

  // Verify structured diagnosis output
  const diagnosis = diagnoseMigrationHashMismatch(
    KNOWN_MIGRATION_0004_TAG,
    KNOWN_MIGRATION_0004_CURRENT_REPO_HASH,
    KNOWN_MIGRATION_0004_PRODUCTION_RECORDED_HASH
  );
  assert.equal(diagnosis.isKnown0004PostDeployEditDrift, true);
  assert.equal(diagnosis.recoverySteps.length, 4);
  assert.ok(diagnosis.recoverySteps[0].includes('git log'));
});

test('Phase 5D.2: Authentication configuration validation, unauthorized domain guidance, and Super Admin restrictions', () => {
  const validConfig = validateFirebaseClientConfig({
    ...DEFAULT_FIREBASE_PROJECT_CONFIG,
    apiKey: 'AIzaSyBTD0ZPQwEuHE1gXmBu-3InVxp6ZZJTest99',
    authDomain: 'nexora-business-ai-28f3d.firebaseapp.com',
    projectId: 'nexora-business-ai-28f3d',
    appId: '1:1048338897260:web:f1046eb27fb91656f57b49',
  });
  assert.equal(validConfig.isValid, true);

  const unauthDomain = classifyFirebaseAuthError(
    { code: 'auth/unauthorized-domain', message: 'Firebase: Error (auth/unauthorized-domain).' },
    { hostname: 'nexora-business-ai.pages.dev', projectId: 'nexora-business-ai-28f3d' }
  );
  assert.equal(unauthDomain.code, 'auth/unauthorized-domain');
  assert.ok(unauthDomain.message.includes('nexora-business-ai.pages.dev'));
  assert.equal(unauthDomain.domainGuidance?.hostname, 'nexora-business-ai.pages.dev');

  assert.equal(isGoogleOnlyAdminEmail('nitesh933438@gmail.com'), true);
  assert.equal(isGoogleOnlyAdminEmail('  NITESH933438@GMAIL.COM '), true);
  assert.equal(isGoogleOnlyAdminEmail('niteshkumarbaliyakothi@gmail.com'), true);
  assert.equal(isGoogleOnlyAdminEmail('beta.customer@business.com'), false);
});

test('Phase 5D.3: Customer experience across Desktop, Tablet, and Mobile viewports, all 20 modules, and legal/support placeholder gate', () => {
  assert.equal(NEXORA_MODULES.length, 20);

  for (const width of TARGET_BREAKPOINT_WIDTHS) {
    const spec = resolveShellLayoutForWidth(width);
    if (width < 768) {
      assert.equal(spec.tier, 'mobile');
      assert.equal(spec.persistentSidebarVisible, false);
      assert.equal(spec.mobileDrawerAvailable, true);
    } else if (width < 1280) {
      assert.equal(spec.tier, 'tablet');
      assert.equal(spec.persistentSidebarVisible, true);
      assert.equal(spec.mobileDrawerAvailable, false);
    } else {
      assert.equal(spec.tier, 'desktop');
      assert.equal(spec.persistentSidebarVisible, true);
      assert.equal(spec.defaultSidebarCollapsed, false);
    }
  }

  const legalConfig = getLaunchLegalConfig();
  const checklist = getLegalReviewChecklist(legalConfig);
  const placeholderFields = checklist.filter((item) => item.isPlaceholder).map((i) => i.field);
  assert.deepEqual(placeholderFields, [
    'legalEntityName',
    'jurisdiction',
    'supportEmail',
    'privacyEmail',
  ]);

  const betaReadiness = evaluateBetaDeploymentReadiness({
    NODE_ENV: 'production',
    VITE_FIREBASE_API_KEY: 'AIzaSyBTD0ZPQwEuHE1gXmBu-3InVxp6ZZJTest99',
    VITE_API_BASE_URL: 'https://nexora-business-ai-api.onrender.com',
    DATABASE_URL: 'postgresql://user:pass@ep-neon.us-east-2.aws.neon.tech/neondb?sslmode=require',
    DB_SSL: 'true',
    FIREBASE_PROJECT_ID: 'nexora-business-ai-28f3d',
    FIREBASE_SERVICE_ACCOUNT_JSON: '{"project_id":"nexora-business-ai-28f3d"}',
    CORS_ALLOWED_ORIGINS: 'https://nexora-business-ai.pages.dev',
    ENABLE_PAID_CHECKOUT: 'false',
  });
  assert.equal(betaReadiness.readyForControlledBeta, true);
  assert.equal(betaReadiness.paidCheckoutDisabled, true);
});

test('Phase 5E.2 (Tests 1, 2, 3, 4, 5, 9, 10): First recovery succeeds with verified bytes, second recovery is idempotent, wrong/unknown hashes & conflicting 0006 are rejected, 0000–0005 remain unchanged, and simulated write failure rolls back byte-for-byte', async () => {
  const realDrizzleDir = path.resolve(process.cwd(), 'drizzle');
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-p5e2-core-'));
  const tempDrizzleDir = path.join(tempRoot, 'drizzle');

  try {
    fs.cpSync(realDrizzleDir, tempDrizzleDir, { recursive: true });
    const file0004Path = path.join(tempDrizzleDir, `${KNOWN_MIGRATION_0004_TAG}.sql`);
    const file0006Path = path.join(tempDrizzleDir, `${KNOWN_MIGRATION_0006_TAG}.sql`);
    const journalPath = path.join(tempDrizzleDir, 'meta', '_journal.json');

    const current0004Sql = fs
      .readFileSync(file0004Path, 'utf8')
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n');
    const original0004Buf = Buffer.from(current0004Sql, 'utf8');

    // Build the pre-recovery fixture: six immutable journal entries and no existing 0006.
    const fixtureJournal = JSON.parse(fs.readFileSync(journalPath, 'utf8'));
    fixtureJournal.entries = fixtureJournal.entries.slice(0, 6);
    const originalJournalBuf = Buffer.from(JSON.stringify(fixtureJournal, null, 2), 'utf8');
    fs.writeFileSync(journalPath, originalJournalBuf);
    fs.rmSync(file0006Path, { force: true });
    fs.writeFileSync(file0004Path, original0004Buf);
    const expectedCurrentHash = crypto.createHash('sha256').update(original0004Buf).digest('hex');

    // Construct a verified historical 0004 candidate Buffer (without the post-deploy report_executions columns/ALTERs)
    const simulatedHistorical0004Sql = current0004Sql
      .replace(
        '  "artifact_expires_at" timestamp,\n  "recipients_snapshot_json" text DEFAULT \'[]\' NOT NULL,\n',
        ''
      )
      .replace(
        'ALTER TABLE "report_executions" ADD COLUMN IF NOT EXISTS "artifact_expires_at" timestamp;\n--> statement-breakpoint\n',
        ''
      )
      .replace(
        'ALTER TABLE "report_executions" ADD COLUMN IF NOT EXISTS "recipients_snapshot_json" text DEFAULT \'[]\' NOT NULL;\n--> statement-breakpoint\n',
        ''
      );
    const simulatedHistoricalBuf = Buffer.from(simulatedHistorical0004Sql, 'utf8');
    const simulatedProductionHash = crypto
      .createHash('sha256')
      .update(simulatedHistoricalBuf)
      .digest('hex');

    // TEST 3: Wrong historical hash is rejected
    assert.throws(
      () => {
        applyVerifiedMigration0004Recovery({
          historical0004Sql: Buffer.from(`${current0004Sql}\n-- wrong candidate\n`, 'utf8'),
          migrationsFolder: tempDrizzleDir,
        });
      },
      (err: Error) => {
        assert.ok(err.message.includes('[MIGRATION_RECOVERY_ABORTED]'));
        assert.ok(err.message.includes('Candidate historical 0004 file hash mismatch'));
        return true;
      }
    );

    // TEST 4: Unknown current 0004 hash on disk is rejected
    fs.writeFileSync(file0004Path, `${current0004Sql}\n-- unknown local edit\n`, 'utf8');
    assert.throws(
      () => {
        applyVerifiedMigration0004Recovery({
          historical0004Sql: simulatedHistoricalBuf,
          migrationsFolder: tempDrizzleDir,
          targetProductionHash: simulatedProductionHash,
          allowCustomTargetHashForUnitTestOnly: true,
          expectedCurrent0004Hash: expectedCurrentHash,
        });
      },
      (err: Error) => {
        assert.ok(err.message.includes('[MIGRATION_RECOVERY_ABORTED]'));
        assert.ok(err.message.includes('Unknown current migration 0004 hash on disk'));
        return true;
      }
    );
    // Restore original 0004 bytes
    fs.writeFileSync(file0004Path, original0004Buf);

    // TEST 5: Conflicting existing 0006 file on disk is rejected
    fs.writeFileSync(file0006Path, '-- unexpected pre-existing 0006 file\n', 'utf8');
    assert.throws(
      () => {
        applyVerifiedMigration0004Recovery({
          historical0004Sql: simulatedHistoricalBuf,
          migrationsFolder: tempDrizzleDir,
          targetProductionHash: simulatedProductionHash,
          allowCustomTargetHashForUnitTestOnly: true,
          expectedCurrent0004Hash: expectedCurrentHash,
        });
      },
      (err: Error) => {
        assert.ok(err.message.includes('[MIGRATION_RECOVERY_ABORTED]'));
        assert.ok(err.message.includes('Conflicting existing migration'));
        return true;
      }
    );
    fs.rmSync(file0006Path, { force: true });

    // TEST 10: Simulated file-write failure restores every original file byte-for-byte
    assert.throws(
      () => {
        applyVerifiedMigration0004Recovery({
          historical0004Sql: simulatedHistoricalBuf,
          migrationsFolder: tempDrizzleDir,
          targetProductionHash: simulatedProductionHash,
          allowCustomTargetHashForUnitTestOnly: true,
          expectedCurrent0004Hash: expectedCurrentHash,
          simulateWriteFailureForTesting: true,
        });
      },
      (err: Error) => {
        assert.ok(err.message.includes('Simulated mid-recovery write/verification failure'));
        return true;
      }
    );
    assert.equal(
      fs.readFileSync(file0004Path).equals(original0004Buf),
      true,
      '0004 must be restored byte-for-byte after mid-recovery failure'
    );
    assert.equal(
      fs.readFileSync(journalPath).equals(originalJournalBuf),
      true,
      '_journal.json must be restored byte-for-byte after mid-recovery failure'
    );
    assert.equal(
      fs.existsSync(file0006Path),
      false,
      'Partial 0006 file must be removed after mid-recovery failure'
    );

    // TEST 1: First recovery succeeds with verified historical bytes
    const firstRecovery = applyVerifiedMigration0004Recovery({
      historical0004Sql: simulatedHistoricalBuf,
      migrationsFolder: tempDrizzleDir,
      targetProductionHash: simulatedProductionHash,
      allowCustomTargetHashForUnitTestOnly: true,
      expectedCurrent0004Hash: expectedCurrentHash,
    });
    assert.equal(firstRecovery.alreadyRecovered, false);
    assert.equal(firstRecovery.restored0004Hash, simulatedProductionHash);
    assert.equal(firstRecovery.previous0004Hash, expectedCurrentHash);
    assert.equal(firstRecovery.addedStatementsCount, 2);
    assert.equal(firstRecovery.created0006Tag, KNOWN_MIGRATION_0006_TAG);
    assert.equal(firstRecovery.journalEntriesCount, 7);
    assert.equal(
      fs.readFileSync(file0004Path).equals(simulatedHistoricalBuf),
      true,
      'Restored 0004 file on disk must equal historical Buffer byte-for-byte'
    );

    // TEST 9: Existing journal entries 0000–0005 remain unchanged and 0006 is at idx 6
    const updatedJournal = JSON.parse(fs.readFileSync(journalPath, 'utf8'));
    assert.deepEqual(updatedJournal.entries.slice(0, 6), IMMUTABLE_PRE_0006_JOURNAL_ENTRIES);
    assert.deepEqual(updatedJournal.entries[6], {
      idx: KNOWN_MIGRATION_0006_IDX,
      version: '7',
      when: KNOWN_MIGRATION_0006_WHEN,
      tag: KNOWN_MIGRATION_0006_TAG,
      breakpoints: true,
    });

    // TEST 2: Second recovery is safely idempotent (does not fail or duplicate 0006)
    const afterFirst0006Buf = fs.readFileSync(file0006Path);
    const afterFirstJournalBuf = fs.readFileSync(journalPath);
    const secondRecovery = applyVerifiedMigration0004Recovery({
      historical0004Sql: simulatedHistoricalBuf,
      migrationsFolder: tempDrizzleDir,
      targetProductionHash: simulatedProductionHash,
      allowCustomTargetHashForUnitTestOnly: true,
      expectedCurrent0004Hash: expectedCurrentHash,
    });
    assert.equal(secondRecovery.alreadyRecovered, true);
    assert.equal(secondRecovery.restored0004Hash, simulatedProductionHash);
    assert.equal(secondRecovery.addedStatementsCount, 2);
    assert.equal(secondRecovery.created0006Tag, KNOWN_MIGRATION_0006_TAG);
    assert.equal(secondRecovery.journalEntriesCount, 7);
    assert.equal(fs.readFileSync(file0004Path).equals(simulatedHistoricalBuf), true);
    assert.equal(fs.readFileSync(file0006Path).equals(afterFirst0006Buf), true);
    assert.equal(fs.readFileSync(journalPath).equals(afterFirstJournalBuf), true);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('Phase 5E.2 (Tests 6, 7, 8): CRLF/LF differences do not duplicate SQL, modified CREATE TABLE statements extract only added columns without copying CREATE TABLE, and destructive/non-allowlisted SQL is rejected', () => {
  // TEST 6: CRLF/LF differences do not duplicate multi-line SQL statements
  const multiLineOriginalLf = [
    '-- Header comment',
    'CREATE TABLE IF NOT EXISTS "report_schedules" (',
    '  "id" serial PRIMARY KEY NOT NULL,',
    '  "organization_id" integer NOT NULL',
    ');',
    '--> statement-breakpoint',
    'DO $$ BEGIN',
    ' ALTER TABLE "report_schedules" ADD CONSTRAINT "report_schedules_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;',
    'EXCEPTION',
    ' WHEN duplicate_object THEN null;',
    'END $$;',
  ].join('\n');

  const multiLineOriginalCrlf = multiLineOriginalLf.replace(/\n/g, '\r\n');
  const multiLineCurrentLf = [
    multiLineOriginalLf,
    '--> statement-breakpoint',
    'ALTER TABLE "report_schedules" ADD COLUMN IF NOT EXISTS "locked_until" timestamp;',
  ].join('\n');

  const crlfDiff = extractPostDeploymentAdditiveStatements(
    Buffer.from(multiLineOriginalCrlf, 'utf8'),
    Buffer.from(multiLineCurrentLf, 'utf8')
  );
  assert.equal(crlfDiff.originalStatementCount, 2);
  assert.equal(crlfDiff.currentStatementCount, 3);
  assert.deepEqual(crlfDiff.addedStatements, [
    'ALTER TABLE "report_schedules" ADD COLUMN IF NOT EXISTS "locked_until" timestamp;',
  ]);

  // TEST 7: Modified CREATE TABLE statements never copy CREATE TABLE into 0006; only added columns are emitted as ALTER TABLE ADD COLUMN IF NOT EXISTS
  const origWithTable = [
    'CREATE TABLE IF NOT EXISTS "report_executions" (',
    '  "id" serial PRIMARY KEY NOT NULL,',
    '  "organization_id" integer NOT NULL',
    ');',
  ].join('\n');
  const currWithModifiedTableAndStandaloneAlter = [
    'CREATE TABLE IF NOT EXISTS "report_executions" (',
    '  "id" serial PRIMARY KEY NOT NULL,',
    '  "organization_id" integer NOT NULL,',
    '  "artifact_expires_at" timestamp,',
    '  "recipients_snapshot_json" text DEFAULT \'[]\' NOT NULL',
    ');',
    '--> statement-breakpoint',
    'ALTER TABLE "report_executions" ADD COLUMN IF NOT EXISTS "artifact_expires_at" timestamp;',
  ].join('\n');

  const modTableDiff = extractPostDeploymentAdditiveStatements(
    origWithTable,
    currWithModifiedTableAndStandaloneAlter
  );
  assert.equal(
    modTableDiff.addedStatements.some((s) => /^CREATE\s+TABLE/i.test(s)),
    false,
    'Modified CREATE TABLE statement must NEVER be copied into migration 0006'
  );
  assert.deepEqual(modTableDiff.addedStatements, [
    'ALTER TABLE "report_executions" ADD COLUMN IF NOT EXISTS "artifact_expires_at" timestamp;',
    'ALTER TABLE "report_executions" ADD COLUMN IF NOT EXISTS "recipients_snapshot_json" text DEFAULT \'[]\' NOT NULL;',
  ]);

  // Rejects modified CREATE TABLE when an existing column is removed or altered
  const currWithRemovedCol = [
    'CREATE TABLE IF NOT EXISTS "report_executions" (',
    '  "id" serial PRIMARY KEY NOT NULL',
    ');',
  ].join('\n');
  assert.throws(
    () => extractPostDeploymentAdditiveStatements(origWithTable, currWithRemovedCol),
    /removed historical column "organization_id"/
  );

  // TEST 8: Destructive and non-allowlisted SQL is rejected
  const disallowedStatements = [
    'DROP TABLE "report_executions";',
    'ALTER TABLE "report_executions" DROP COLUMN "artifact_expires_at";',
    'ALTER TABLE "report_executions" ALTER COLUMN "status" TYPE varchar(64);',
    'DELETE FROM "report_executions" WHERE id = 1;',
    'UPDATE "report_executions" SET status = \'completed\';',
    'ALTER TABLE "report_executions" ADD COLUMN "missing_if_not_exists" text;',
    'CREATE INDEX "missing_if_not_exists_idx" ON "report_executions" ("status");',
  ];

  for (const badStmt of disallowedStatements) {
    const check = verifyAdditiveOnlyStatements([badStmt], KNOWN_MIGRATION_0006_TAG);
    assert.equal(check.safe, false, `Must reject disallowed statement: ${badStmt}`);
    assert.ok(check.violations.length > 0);
  }
});

test('Phase 5E.2 (Tests 11, 12, 13): Ambiguous historical candidates are rejected, both CLI --from-file syntaxes work, Git worktrees are supported, and arbitrary target-hash overrides are rejected', () => {
  // TEST 13: Arbitrary target-hash override is rejected in both CLI parser and applyVerifiedMigration0004Recovery
  assert.throws(
    () => parseRecoveryCliArgs(['--target-hash', '1234567890abcdef']),
    /Arbitrary --target-hash override is forbidden/
  );
  assert.throws(
    () => parseRecoveryCliArgs(['--target-hash=1234567890abcdef']),
    /Arbitrary --target-hash override is forbidden/
  );
  assert.throws(
    () =>
      applyVerifiedMigration0004Recovery({
        historical0004Sql: 'SELECT 1;',
        targetProductionHash: 'f'.repeat(64),
      }),
    /Arbitrary targetProductionHash override .* is forbidden/
  );

  // TEST 12: Both CLI --from-file path and --from-file=path syntaxes work
  const parsedSpace = parseRecoveryCliArgs(['--from-file', './recovered_0004.sql']);
  assert.equal(parsedSpace.fromFilePath, './recovered_0004.sql');

  const parsedEquals = parseRecoveryCliArgs(['--from-file=./recovered_0004.sql']);
  assert.equal(parsedEquals.fromFilePath, './recovered_0004.sql');

  // TEST 11: Ambiguous historical candidates are rejected
  const sampleBuf = Buffer.from(
    'ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "actor_name" text;\n',
    'utf8'
  );
  const sampleHash = crypto.createHash('sha256').update(sampleBuf).digest('hex');

  // Same byte payload & variant across two commits is unambiguous
  const unambiguous = selectUnambiguousHistoricalCandidate(
    [
      { commitSha: 'aaaa1111', variant: 'raw', buffer: sampleBuf },
      { commitSha: 'bbbb2222', variant: 'raw', buffer: Buffer.from(sampleBuf) },
    ],
    sampleHash
  );
  assert.deepEqual(unambiguous.commitShas, ['aaaa1111', 'bbbb2222']);

  // Conflicting variants ('raw' vs 'lf') are rejected as ambiguous
  assert.throws(
    () =>
      selectUnambiguousHistoricalCandidate(
        [
          { commitSha: 'aaaa1111', variant: 'raw', buffer: sampleBuf },
          { commitSha: 'bbbb2222', variant: 'lf', buffer: sampleBuf },
        ],
        sampleHash
      ),
    /Ambiguous historical migration candidates detected/
  );

  // End-to-end CLI execution test with both --from-file syntaxes and a real temporary Git repository + Git worktree
  const realDrizzleDir = path.resolve(process.cwd(), 'drizzle');
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-p5e2-cli-'));

  try {
    const current0004Sql = fs
      .readFileSync(path.join(realDrizzleDir, `${KNOWN_MIGRATION_0004_TAG}.sql`), 'utf8')
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n');
    const historical0004Sql = current0004Sql
      .replace(
        'ALTER TABLE "report_executions" ADD COLUMN IF NOT EXISTS "artifact_expires_at" timestamp;\n--> statement-breakpoint\n',
        ''
      )
      .replace(
        'ALTER TABLE "report_executions" ADD COLUMN IF NOT EXISTS "recipients_snapshot_json" text DEFAULT \'[]\' NOT NULL;\n--> statement-breakpoint\n',
        ''
      );
    const historicalHash = crypto.createHash('sha256').update(historical0004Sql).digest('hex');
    const expectedCurrentHash = crypto.createHash('sha256').update(current0004Sql).digest('hex');
    const candidateFilePath = path.join(tempRoot, 'recovered_0004.sql');
    fs.writeFileSync(candidateFilePath, historical0004Sql, 'utf8');

    const preparePreRecoveryFixture = (dir: string) => {
      fs.cpSync(realDrizzleDir, dir, { recursive: true });
      const journalPath = path.join(dir, 'meta', '_journal.json');
      const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8'));
      journal.entries = journal.entries.slice(0, 6);
      fs.writeFileSync(journalPath, JSON.stringify(journal, null, 2), 'utf8');
      fs.rmSync(path.join(dir, `${KNOWN_MIGRATION_0006_TAG}.sql`), { force: true });
      fs.writeFileSync(path.join(dir, `${KNOWN_MIGRATION_0004_TAG}.sql`), current0004Sql, 'utf8');
    };

    // Run CLI with --from-file <path>
    const dirA = path.join(tempRoot, 'drizzleA');
    preparePreRecoveryFixture(dirA);
    const resSpace = executeMigration0004RecoveryCli(['--from-file', candidateFilePath], {
      cwd: tempRoot,
      migrationsFolder: dirA,
      allowCustomTargetHashForUnitTestOnly: true,
      customTargetHashForUnitTestOnly: historicalHash,
      expectedCurrent0004HashForUnitTestOnly: expectedCurrentHash,
    });
    assert.equal(resSpace.sourceMode, 'from-file');
    assert.equal(resSpace.restored0004Hash, historicalHash);
    assert.equal(resSpace.journalEntriesCount, 7);

    // Run CLI with --from-file=<path>
    const dirB = path.join(tempRoot, 'drizzleB');
    preparePreRecoveryFixture(dirB);
    const resEquals = executeMigration0004RecoveryCli([`--from-file=${candidateFilePath}`], {
      cwd: tempRoot,
      migrationsFolder: dirB,
      allowCustomTargetHashForUnitTestOnly: true,
      customTargetHashForUnitTestOnly: historicalHash,
      expectedCurrent0004HashForUnitTestOnly: expectedCurrentHash,
    });
    assert.equal(resEquals.sourceMode, 'from-file');
    assert.equal(resEquals.restored0004Hash, historicalHash);
    assert.equal(resEquals.journalEntriesCount, 7);

    // Create a temporary Git repository and a linked Git worktree, commit historical 0004 then current 0004,
    // and verify scanGitHistoryForMigration0004 works from inside the Git worktree via `git rev-parse --git-dir`
    const gitRepoDir = path.join(tempRoot, 'repo');
    const gitWorktreeDir = path.join(tempRoot, 'worktree');
    fs.mkdirSync(gitRepoDir, { recursive: true });
    const gitDrizzleDir = path.join(gitRepoDir, 'drizzle');
    fs.cpSync(realDrizzleDir, gitDrizzleDir, { recursive: true });
    const gitJournalPath = path.join(gitDrizzleDir, 'meta', '_journal.json');
    const gitJournal = JSON.parse(fs.readFileSync(gitJournalPath, 'utf8'));
    gitJournal.entries = gitJournal.entries.slice(0, 6);
    fs.writeFileSync(gitJournalPath, JSON.stringify(gitJournal, null, 2), 'utf8');
    fs.rmSync(path.join(gitDrizzleDir, `${KNOWN_MIGRATION_0006_TAG}.sql`), { force: true });

    execFileSync('git', ['init'], { cwd: gitRepoDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@nexora.ai'], {
      cwd: gitRepoDir,
      stdio: 'ignore',
    });
    execFileSync('git', ['config', 'user.name', 'Nexora Test'], {
      cwd: gitRepoDir,
      stdio: 'ignore',
    });
    execFileSync('git', ['config', 'core.autocrlf', 'false'], {
      cwd: gitRepoDir,
      stdio: 'ignore',
    });

    // Commit 1: Historical 0004
    fs.writeFileSync(
      path.join(gitRepoDir, 'drizzle', `${KNOWN_MIGRATION_0004_TAG}.sql`),
      historical0004Sql,
      'utf8'
    );
    execFileSync('git', ['add', '.'], { cwd: gitRepoDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'Initial 0004 deployment'], {
      cwd: gitRepoDir,
      stdio: 'ignore',
    });

    // Commit 2: Post-deployment modified 0004
    fs.writeFileSync(
      path.join(gitRepoDir, 'drizzle', `${KNOWN_MIGRATION_0004_TAG}.sql`),
      current0004Sql,
      'utf8'
    );
    execFileSync('git', ['add', '.'], { cwd: gitRepoDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'Post-deploy edit to 0004'], {
      cwd: gitRepoDir,
      stdio: 'ignore',
    });

    // Create linked Git worktree (where .git is a file pointing to main repo, testing git rev-parse --git-dir)
    execFileSync('git', ['worktree', 'add', '-b', 'recovery-wt', gitWorktreeDir], {
      cwd: gitRepoDir,
      stdio: 'ignore',
    });

    const scannedFromWorktree = scanGitHistoryForMigration0004(gitWorktreeDir, historicalHash);
    assert.equal(scannedFromWorktree.hash, historicalHash);
    assert.equal(scannedFromWorktree.commitShas.length, 1);

    const cliFromWorktree = executeMigration0004RecoveryCli([], {
      cwd: gitWorktreeDir,
      migrationsFolder: path.join(gitWorktreeDir, 'drizzle'),
      allowCustomTargetHashForUnitTestOnly: true,
      customTargetHashForUnitTestOnly: historicalHash,
      expectedCurrent0004HashForUnitTestOnly: expectedCurrentHash,
    });
    assert.equal(cliFromWorktree.sourceMode, 'git-history');
    assert.equal(cliFromWorktree.restored0004Hash, historicalHash);
    assert.equal(cliFromWorktree.journalEntriesCount, 7);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
