import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import {
  ALL_REQUIRED_FOREIGN_KEYS,
  ALL_REQUIRED_INDEXES,
  ALL_REQUIRED_TABLES,
  inspectMigrationSafety,
  loadExpectedMigrations,
  REQUIRED_PHASE_4D4_COLUMNS,
  REQUIRED_PHASE_4D4_POST_DEPLOY_SYNC_COLUMNS,
  REQUIRED_PHASE_4D4_POST_DEPLOY_SYNC_INDEXES,
  sanitizeVerificationError,
  splitNormalizedMigrationStatements,
  verifyAdditiveOnlyStatements,
  verifyHistoricalMigrationFileCandidate,
  verifyPreMigrationReadiness,
  verifyProductionMigrations,
} from '../src/db/verifyProductionMigrations';

const ALL_MOCK_COLUMN_ROWS = [
  { table_name: 'employees', column_name: 'shift_id' },
  ...REQUIRED_PHASE_4D4_COLUMNS.map((c) => ({ table_name: c.table, column_name: c.column })),
  ...REQUIRED_PHASE_4D4_POST_DEPLOY_SYNC_COLUMNS.map((c) => ({
    table_name: c.table,
    column_name: c.column,
  })),
];

const ALL_MOCK_TABLES_ROW = {
  stock_transfers: 'stock_transfers',
  stock_transfer_items: 'stock_transfer_items',
  report_schedules: 'report_schedules',
  report_executions: 'report_executions',
  rate_limit_buckets: 'rate_limit_buckets',
  idempotency_keys: 'idempotency_keys',
  account_deletion_requests: 'account_deletion_requests',
};

describe('Phase 3B-10B, 4C-3.1, 4D-4.2 & 5A.1 — Production Migration Assertion Guard', () => {
  it('loads expected sequential migrations from drizzle/meta/_journal.json including 0002, 0003, 0004, 0005, and 0006', () => {
    const migrations = loadExpectedMigrations();
    assert.equal(migrations.length, 7);
    assert.deepEqual(
      migrations.map((m) => ({ idx: m.idx, tag: m.tag, when: m.when })),
      [
        { idx: 0, tag: '0000_violet_venus', when: 1794581005194 },
        { idx: 1, tag: '0001_fantastic_thor_girl', when: 1796320053374 },
        { idx: 2, tag: '0002_stock_transfers', when: 1796459530411 },
        { idx: 3, tag: '0003_attendance_shift_uniqueness', when: 1796545930411 },
        { idx: 4, tag: '0004_phase4d4_reporting_and_schedules', when: 1796632330411 },
        { idx: 5, tag: '0005_phase5a1_hardening', when: 1796718730411 },
        { idx: 6, tag: '0006_phase4d4_post_deploy_sync', when: 1796805130411 },
      ]
    );
    for (const m of migrations) {
      assert.match(m.hash, /^[a-f0-9]{64}$/);
    }
  });

  it('Pre-migration readiness verifies pending 0004 safely, 0003 reconciles duplicates, 0004 is idempotent on repeat run, and post-migration verifies PASS', async () => {
    const pglite = new PGlite();
    try {
      const expected = loadExpectedMigrations();

      await pglite.exec(`
        CREATE SCHEMA IF NOT EXISTS drizzle;
        CREATE TABLE drizzle.__drizzle_migrations (
          id SERIAL PRIMARY KEY,
          hash text NOT NULL,
          created_at bigint
        );
        CREATE TABLE public.organizations (id serial PRIMARY KEY, name text DEFAULT 'Org' NOT NULL);
        CREATE TABLE public.users (id serial PRIMARY KEY, uid text NOT NULL, email text NOT NULL);
        CREATE TABLE public.warehouses (id serial PRIMARY KEY);
        CREATE TABLE public.products (id serial PRIMARY KEY);
        CREATE TABLE public.saved_reports (
          id serial PRIMARY KEY,
          organization_id integer NOT NULL REFERENCES public.organizations(id) ON DELETE cascade,
          user_id integer NOT NULL REFERENCES public.users(id) ON DELETE cascade,
          name text NOT NULL,
          category text NOT NULL,
          config_json text NOT NULL,
          created_at timestamp DEFAULT now() NOT NULL
        );
        CREATE TABLE public.shifts (
          id serial PRIMARY KEY,
          organization_id integer NOT NULL REFERENCES public.organizations(id) ON DELETE cascade,
          name text NOT NULL
        );
        CREATE TABLE public.employees (
          id serial PRIMARY KEY,
          organization_id integer NOT NULL REFERENCES public.organizations(id) ON DELETE cascade,
          full_name text NOT NULL
        );
        CREATE TABLE public.attendance (
          id serial PRIMARY KEY,
          organization_id integer NOT NULL REFERENCES public.organizations(id) ON DELETE cascade,
          employee_id integer NOT NULL REFERENCES public.employees(id) ON DELETE cascade,
          shift_id integer REFERENCES public.shifts(id) ON DELETE set null,
          date text NOT NULL,
          status text DEFAULT 'present' NOT NULL,
          check_in timestamp,
          check_out timestamp,
          check_in_loc text,
          check_out_loc text,
          total_working_minutes integer DEFAULT 0 NOT NULL,
          late_minutes integer DEFAULT 0 NOT NULL,
          early_exit_minutes integer DEFAULT 0 NOT NULL,
          is_correction boolean DEFAULT false NOT NULL,
          correction_reason text,
          correction_approved_by text,
          created_at timestamp DEFAULT now() NOT NULL
        );
        CREATE TABLE public.attendance_breaks (
          id serial PRIMARY KEY,
          attendance_id integer NOT NULL REFERENCES public.attendance(id) ON DELETE cascade,
          start_time timestamp NOT NULL,
          end_time timestamp,
          duration_minutes integer DEFAULT 0 NOT NULL,
          type text DEFAULT 'lunch' NOT NULL
        );
        CREATE TABLE public.audit_logs (
          id serial PRIMARY KEY,
          organization_id integer NOT NULL REFERENCES public.organizations(id) ON DELETE cascade,
          actor_user_id integer,
          actor_email text NOT NULL,
          action text NOT NULL,
          entity_type text NOT NULL,
          entity_id text,
          metadata_json text,
          created_at timestamp DEFAULT now() NOT NULL
        );
      `);

      // Seed existing production-like data before migrations 0002, 0003, 0004
      await pglite.exec(`
        INSERT INTO public.organizations (id, name) VALUES (1, 'Migration Test Org');
        INSERT INTO public.users (id, uid, email) VALUES (1, 'uid-mig-1', 'owner@mig.test');
        INSERT INTO public.saved_reports (id, organization_id, user_id, name, category, config_json)
        VALUES (1, 1, 1, 'Existing Legacy Sales Report', 'financial', '{}');
        INSERT INTO public.shifts (id, organization_id, name) VALUES (1, 1, 'Day Shift');
        INSERT INTO public.employees (id, organization_id, full_name) VALUES (1, 1, 'Amina Patel');

        INSERT INTO public.attendance (id, organization_id, employee_id, shift_id, date, status, total_working_minutes, correction_reason)
        VALUES (10, 1, 1, NULL, '2026-11-10', 'absent', 0, 'Automated absent mark');

        INSERT INTO public.attendance (id, organization_id, employee_id, shift_id, date, status, check_in, check_out, check_in_loc, check_out_loc, total_working_minutes)
        VALUES (11, 1, 1, 1, '2026-11-10', 'present', '2026-11-10 09:00:00', '2026-11-10 17:30:00', 'HQ Gate', 'HQ Gate', 510);

        INSERT INTO public.attendance_breaks (id, attendance_id, start_time, duration_minutes, type)
        VALUES (100, 10, '2026-11-10 13:00:00', 30, 'lunch');
      `);

      // Record 0000 and 0001 as already applied, then run pre-migration readiness check
      for (const m of expected.slice(0, 2)) {
        await pglite.query(
          'INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1, $2)',
          [m.hash, m.when]
        );
      }

      const preReport = await verifyPreMigrationReadiness((sql) => pglite.query(sql));
      assert.equal(preReport.ready, true);
      assert.equal(preReport.appliedMigrations.length, 2);
      assert.deepEqual(
        preReport.pendingMigrations.map((m) => m.tag),
        [
          '0002_stock_transfers',
          '0003_attendance_shift_uniqueness',
          '0004_phase4d4_reporting_and_schedules',
          '0005_phase5a1_hardening',
          '0006_phase4d4_post_deploy_sync',
        ]
      );
      assert.deepEqual(preReport.verifiedPrerequisiteTables, [
        'public.organizations',
        'public.users',
        'public.saved_reports',
      ]);

      const runSqlFile = async (filename: string) => {
        const sqlContent = fs.readFileSync(
          path.resolve(process.cwd(), 'drizzle', filename),
          'utf8'
        );
        for (const stmt of sqlContent.split('--> statement-breakpoint')) {
          if (stmt.trim()) {
            await pglite.exec(stmt);
          }
        }
      };

      await runSqlFile('0002_stock_transfers.sql');
      await runSqlFile('0003_attendance_shift_uniqueness.sql');
      // Execute 0004, 0005 & 0006 TWICE to prove repeat-execution idempotency with zero data loss
      await runSqlFile('0004_phase4d4_reporting_and_schedules.sql');
      await runSqlFile('0004_phase4d4_reporting_and_schedules.sql');
      await runSqlFile('0005_phase5a1_hardening.sql');
      await runSqlFile('0005_phase5a1_hardening.sql');
      await runSqlFile('0006_phase4d4_post_deploy_sync.sql');
      await runSqlFile('0006_phase4d4_post_deploy_sync.sql');

      for (const m of expected.slice(2)) {
        await pglite.query(
          'INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1, $2)',
          [m.hash, m.when]
        );
      }

      const report = await verifyProductionMigrations((sql) => pglite.query(sql));
      assert.equal(report.verifiedMigrations.length, 7);
      assert.equal(report.verifiedMigrations[2]?.tag, '0002_stock_transfers');
      assert.equal(report.verifiedMigrations[3]?.tag, '0003_attendance_shift_uniqueness');
      assert.equal(report.verifiedMigrations[4]?.tag, '0004_phase4d4_reporting_and_schedules');
      assert.equal(report.verifiedMigrations[5]?.tag, '0005_phase5a1_hardening');
      assert.equal(report.verifiedMigrations[6]?.tag, '0006_phase4d4_post_deploy_sync');
      assert.deepEqual(report.verifiedTables, [...ALL_REQUIRED_TABLES]);
      for (const col of REQUIRED_PHASE_4D4_POST_DEPLOY_SYNC_COLUMNS) {
        assert.ok(
          report.verifiedColumns.includes(`public.${col.table}.${col.column}`),
          `Expected verified column public.${col.table}.${col.column}`
        );
      }
      for (const idx of REQUIRED_PHASE_4D4_POST_DEPLOY_SYNC_INDEXES) {
        assert.ok(
          report.verifiedIndexes.includes(idx),
          `Expected verified index ${idx}`
        );
      }
      assert.equal(report.verifiedForeignKeys.length, ALL_REQUIRED_FOREIGN_KEYS.length);
      assert.equal(report.verifiedIndexes.length, ALL_REQUIRED_INDEXES.length);

      // Verify existing saved_reports row was preserved with safe defaults
      const preservedReport = await pglite.query<{
        id: number;
        name: string;
        report_type: string;
        is_favorite: boolean;
      }>('SELECT id, name, report_type, is_favorite FROM public.saved_reports');
      assert.equal(preservedReport.rows.length, 1);
      assert.equal(preservedReport.rows[0].name, 'Existing Legacy Sales Report');
      assert.equal(preservedReport.rows[0].report_type, 'sales');
      assert.equal(preservedReport.rows[0].is_favorite, false);

      // Verify unique idempotency index on report_executions blocks duplicate slot inserts
      await pglite.query(
        "INSERT INTO public.report_executions (organization_id, report_name, report_type, idempotency_key) VALUES (1, 'Daily Sales', 'sales', 'sched:1:slot:2026-12-08T09:00')"
      );
      await assert.rejects(
        async () => {
          await pglite.query(
            "INSERT INTO public.report_executions (organization_id, report_name, report_type, idempotency_key) VALUES (1, 'Daily Sales', 'sales', 'sched:1:slot:2026-12-08T09:00')"
          );
        },
        (err: any) => String(err?.code || '') === '23505'
      );

      // Verify duplicate reconciliation preserved worked attendance (id=11), relinked break, and wrote audit log
      const survivingAtt = await pglite.query<{
        id: number;
        status: string;
        total_working_minutes: number;
        shift_id: number | null;
      }>('SELECT id, status, total_working_minutes, shift_id FROM public.attendance');
      assert.equal(survivingAtt.rows.length, 1);
      assert.equal(survivingAtt.rows[0].id, 11);
      assert.equal(survivingAtt.rows[0].status, 'present');
      assert.equal(survivingAtt.rows[0].total_working_minutes, 510);
      assert.equal(survivingAtt.rows[0].shift_id, 1);

      const relinkedBreaks = await pglite.query<{ attendance_id: number }>(
        'SELECT attendance_id FROM public.attendance_breaks WHERE id = 100'
      );
      assert.equal(relinkedBreaks.rows[0]?.attendance_id, 11);

      const auditRows = await pglite.query<{ action: string }>(
        "SELECT action FROM public.audit_logs WHERE action = 'ATTENDANCE_DUPLICATE_RECONCILED'"
      );
      assert.equal(auditRows.rows.length, 1);

      // Unique index now blocks duplicate (org, emp, date) inserts
      await assert.rejects(
        async () => {
          await pglite.query(
            "INSERT INTO public.attendance (organization_id, employee_id, date, status) VALUES (1, 1, '2026-11-10', 'absent')"
          );
        },
        (err: any) => String(err?.code || '') === '23505'
      );
    } finally {
      await pglite.close();
    }
  });

  it('Migration 0002 missing: FAIL', async () => {
    const expected = loadExpectedMigrations();
    const without0002 = expected.filter((m) => m.tag !== '0002_stock_transfers');

    await assert.rejects(
      async () => {
        await verifyProductionMigrations(async (sql) => {
          if (sql.includes('drizzle.__drizzle_migrations')) {
            return {
              rows: without0002.map((m, i) => ({
                id: i + 1,
                hash: m.hash,
                created_at: String(m.when),
              })),
            };
          }
          return { rows: [] };
        });
      },
      (err: Error) => {
        assert.match(err.message, /\[MIGRATION_VERIFY_FAILED\]/);
        assert.match(err.message, /0002_stock_transfers/);
        assert.match(err.message, /NOT applied in drizzle\.__drizzle_migrations/);
        return true;
      }
    );
  });

  it('Migration 0003 missing: FAIL', async () => {
    const expected = loadExpectedMigrations();
    const without0003 = expected.filter((m) => m.tag !== '0003_attendance_shift_uniqueness');

    await assert.rejects(
      async () => {
        await verifyProductionMigrations(async (sql) => {
          if (sql.includes('drizzle.__drizzle_migrations')) {
            return {
              rows: without0003.map((m, i) => ({
                id: i + 1,
                hash: m.hash,
                created_at: String(m.when),
              })),
            };
          }
          return { rows: [] };
        });
      },
      (err: Error) => {
        assert.match(err.message, /\[MIGRATION_VERIFY_FAILED\]/);
        assert.match(err.message, /0003_attendance_shift_uniqueness/);
        assert.match(err.message, /NOT applied in drizzle\.__drizzle_migrations/);
        return true;
      }
    );
  });

  it('Migration 0004 missing: FAIL', async () => {
    const expected = loadExpectedMigrations();
    const without0004 = expected.filter((m) => m.tag !== '0004_phase4d4_reporting_and_schedules');

    await assert.rejects(
      async () => {
        await verifyProductionMigrations(async (sql) => {
          if (sql.includes('drizzle.__drizzle_migrations')) {
            return {
              rows: without0004.map((m, i) => ({
                id: i + 1,
                hash: m.hash,
                created_at: String(m.when),
              })),
            };
          }
          return { rows: [] };
        });
      },
      (err: Error) => {
        assert.match(err.message, /\[MIGRATION_VERIFY_FAILED\]/);
        assert.match(err.message, /0004_phase4d4_reporting_and_schedules/);
        assert.match(err.message, /NOT applied in drizzle\.__drizzle_migrations/);
        return true;
      }
    );
  });

  it('Incorrect migration hash: FAIL', async () => {
    const expected = loadExpectedMigrations();

    await assert.rejects(
      async () => {
        await verifyProductionMigrations(async (sql) => {
          if (sql.includes('drizzle.__drizzle_migrations')) {
            return {
              rows: expected.map((m, i) => ({
                id: i + 1,
                hash: m.tag === '0004_phase4d4_reporting_and_schedules' ? '0'.repeat(64) : m.hash,
                created_at: String(m.when),
              })),
            };
          }
          return { rows: [] };
        });
      },
      (err: Error) => {
        assert.match(err.message, /\[MIGRATION_VERIFY_FAILED\]/);
        assert.match(err.message, /0004_phase4d4_reporting_and_schedules/);
        assert.match(err.message, /hash mismatch/);
        return true;
      }
    );
  });

  it('Missing stock_transfers table: FAIL', async () => {
    const expected = loadExpectedMigrations();

    await assert.rejects(
      async () => {
        await verifyProductionMigrations(async (sql) => {
          if (sql.includes('drizzle.__drizzle_migrations')) {
            return {
              rows: expected.map((m, i) => ({
                id: i + 1,
                hash: m.hash,
                created_at: String(m.when),
              })),
            };
          }
          if (sql.includes('to_regclass')) {
            return {
              rows: [{ ...ALL_MOCK_TABLES_ROW, stock_transfers: null }],
            };
          }
          return { rows: [] };
        });
      },
      (err: Error) => {
        assert.match(err.message, /\[MIGRATION_VERIFY_FAILED\]/);
        assert.match(err.message, /Required table 'public\.stock_transfers' is missing/);
        return true;
      }
    );
  });

  it('Missing stock_transfer_items table: FAIL', async () => {
    const expected = loadExpectedMigrations();

    await assert.rejects(
      async () => {
        await verifyProductionMigrations(async (sql) => {
          if (sql.includes('drizzle.__drizzle_migrations')) {
            return {
              rows: expected.map((m, i) => ({
                id: i + 1,
                hash: m.hash,
                created_at: String(m.when),
              })),
            };
          }
          if (sql.includes('to_regclass')) {
            return {
              rows: [{ ...ALL_MOCK_TABLES_ROW, stock_transfer_items: null }],
            };
          }
          return { rows: [] };
        });
      },
      (err: Error) => {
        assert.match(err.message, /\[MIGRATION_VERIFY_FAILED\]/);
        assert.match(err.message, /Required table 'public\.stock_transfer_items' is missing/);
        return true;
      }
    );
  });

  it('Missing report_schedules or report_executions table: FAIL', async () => {
    const expected = loadExpectedMigrations();

    await assert.rejects(
      async () => {
        await verifyProductionMigrations(async (sql) => {
          if (sql.includes('drizzle.__drizzle_migrations')) {
            return {
              rows: expected.map((m, i) => ({
                id: i + 1,
                hash: m.hash,
                created_at: String(m.when),
              })),
            };
          }
          if (sql.includes('to_regclass')) {
            return {
              rows: [{ ...ALL_MOCK_TABLES_ROW, report_schedules: null }],
            };
          }
          return { rows: [] };
        });
      },
      (err: Error) => {
        assert.match(err.message, /\[MIGRATION_VERIFY_FAILED\]/);
        assert.match(err.message, /Required table 'public\.report_schedules' is missing/);
        return true;
      }
    );
  });

  it('Missing required foreign key: FAIL', async () => {
    const expected = loadExpectedMigrations();

    await assert.rejects(
      async () => {
        await verifyProductionMigrations(async (sql) => {
          if (sql.includes('drizzle.__drizzle_migrations')) {
            return {
              rows: expected.map((m, i) => ({
                id: i + 1,
                hash: m.hash,
                created_at: String(m.when),
              })),
            };
          }
          if (sql.includes('to_regclass')) {
            return { rows: [ALL_MOCK_TABLES_ROW] };
          }
          if (sql.includes('information_schema.columns')) {
            return { rows: ALL_MOCK_COLUMN_ROWS };
          }
          if (sql.includes('pg_constraint')) {
            return {
              rows: ALL_REQUIRED_FOREIGN_KEYS.filter(
                (fk) => fk !== 'report_executions_schedule_id_report_schedules_id_fk'
              ).map((fk) => ({
                constraint_name: fk,
              })),
            };
          }
          return { rows: [] };
        });
      },
      (err: Error) => {
        assert.match(err.message, /\[MIGRATION_VERIFY_FAILED\]/);
        assert.match(err.message, /Missing required foreign key constraint\(s\)/);
        assert.match(err.message, /report_executions_schedule_id_report_schedules_id_fk/);
        return true;
      }
    );
  });

  it('Missing required index: FAIL', async () => {
    const expected = loadExpectedMigrations();

    await assert.rejects(
      async () => {
        await verifyProductionMigrations(async (sql) => {
          if (sql.includes('drizzle.__drizzle_migrations')) {
            return {
              rows: expected.map((m, i) => ({
                id: i + 1,
                hash: m.hash,
                created_at: String(m.when),
              })),
            };
          }
          if (sql.includes('to_regclass')) {
            return { rows: [ALL_MOCK_TABLES_ROW] };
          }
          if (sql.includes('information_schema.columns')) {
            return { rows: ALL_MOCK_COLUMN_ROWS };
          }
          if (sql.includes('pg_constraint')) {
            return {
              rows: ALL_REQUIRED_FOREIGN_KEYS.map((fk) => ({
                constraint_name: fk,
              })),
            };
          }
          if (sql.includes('pg_indexes')) {
            return {
              rows: ALL_REQUIRED_INDEXES.filter(
                (idx) => idx !== 'report_executions_org_idemp_uidx'
              ).map((idx) => ({ indexname: idx })),
            };
          }
          return { rows: [] };
        });
      },
      (err: Error) => {
        assert.match(err.message, /\[MIGRATION_VERIFY_FAILED\]/);
        assert.match(err.message, /Missing required index\(es\)/);
        assert.match(err.message, /report_executions_org_idemp_uidx/);
        return true;
      }
    );
  });

  it('rejects destructive SQL in inspectMigrationSafety and confirms 0004 is strictly additive', () => {
    const unsafe = inspectMigrationSafety('DROP TABLE "report_schedules"; TRUNCATE TABLE users;', '9999_unsafe');
    assert.equal(unsafe.safe, false);
    assert.ok(unsafe.violations.length >= 2);

    const migration0004Sql = fs.readFileSync(
      path.resolve(process.cwd(), 'drizzle', '0004_phase4d4_reporting_and_schedules.sql'),
      'utf8'
    );
    const safe0004 = inspectMigrationSafety(migration0004Sql, '0004_phase4d4_reporting_and_schedules');
    assert.equal(safe0004.safe, true);
    assert.deepEqual(safe0004.violations, []);

    const migration0005Sql = fs.readFileSync(
      path.resolve(process.cwd(), 'drizzle', '0005_phase5a1_hardening.sql'),
      'utf8'
    );
    const safe0005 = inspectMigrationSafety(migration0005Sql, '0005_phase5a1_hardening');
    assert.equal(safe0005.safe, true);
    assert.deepEqual(safe0005.violations, []);

    const migration0006Sql = fs.readFileSync(
      path.resolve(process.cwd(), 'drizzle', '0006_phase4d4_post_deploy_sync.sql'),
      'utf8'
    );
    const safe0006 = inspectMigrationSafety(migration0006Sql, '0006_phase4d4_post_deploy_sync');
    assert.equal(safe0006.safe, true);
    assert.deepEqual(safe0006.violations, []);
  });

  it('redacts connection strings and credentials from error output', () => {
    const fakeUrl = 'postgresql://neondb_owner:SuperSecretPass999@ep-test-pooler.neon.tech/neondb?sslmode=require';
    const rawErr = new Error(`Connection failed for ${fakeUrl} with password SuperSecretPass999`);
    const sanitized = sanitizeVerificationError(rawErr, fakeUrl);
    assert.equal(sanitized.includes('SuperSecretPass999'), false);
    assert.equal(sanitized.includes('ep-test-pooler.neon.tech'), false);
    assert.match(sanitized, /\[REDACTED_DATABASE_URL\]/);
  });

  it('Phase 5E.2: enforces strict positive additive allowlist and raw Buffer verification on 0004 and 0006 statements', () => {
    const raw0004Buf = fs.readFileSync(
      path.resolve(process.cwd(), 'drizzle', '0004_phase4d4_reporting_and_schedules.sql')
    );
    const statements0004 = splitNormalizedMigrationStatements(raw0004Buf.toString('utf8'));
    assert.equal(statements0004.length, 23);

    const allowlist0004 = verifyAdditiveOnlyStatements(
      statements0004,
      '0004_phase4d4_reporting_and_schedules'
    );
    assert.equal(allowlist0004.safe, true);
    assert.deepEqual(allowlist0004.violations, []);

    const candidateCheck = verifyHistoricalMigrationFileCandidate(raw0004Buf);
    assert.equal(candidateCheck.rawBuffer.equals(raw0004Buf), true);
    assert.equal(candidateCheck.safe, true);
    assert.equal(candidateCheck.matchesTargetHash, true);

    const raw0006Buf = fs.readFileSync(
      path.resolve(process.cwd(), 'drizzle', '0006_phase4d4_post_deploy_sync.sql')
    );
    const statements0006 = splitNormalizedMigrationStatements(raw0006Buf.toString('utf8'));
    assert.equal(statements0006.length, 15);

    const allowlist0006 = verifyAdditiveOnlyStatements(
      statements0006,
      '0006_phase4d4_post_deploy_sync'
    );
    assert.equal(allowlist0006.safe, true);
    assert.deepEqual(allowlist0006.violations, []);
  });

  it('Migration 0006 missing from journal fails loadExpectedMigrations', () => {
    const realDrizzleDir = path.resolve(process.cwd(), 'drizzle');
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nexora-mig0006-req-'));
    try {
      fs.cpSync(realDrizzleDir, tempDir, { recursive: true });
      const journalPath = path.join(tempDir, 'meta', '_journal.json');
      const journal = JSON.parse(fs.readFileSync(journalPath, 'utf8'));
      journal.entries = journal.entries.filter(
        (e: { tag: string }) => e.tag !== '0006_phase4d4_post_deploy_sync'
      );
      fs.writeFileSync(journalPath, JSON.stringify(journal, null, 2), 'utf8');

      assert.throws(
        () => loadExpectedMigrations(tempDir),
        (err: Error) => {
          assert.match(err.message, /\[MIGRATION_VERIFY_FAILED\]/);
          assert.match(err.message, /0006_phase4d4_post_deploy_sync/);
          assert.match(err.message, /missing from drizzle\/meta\/_journal\.json/);
          return true;
        }
      );
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('Migration 0006 missing from drizzle.__drizzle_migrations: FAIL', async () => {
    const expected = loadExpectedMigrations();
    const without0006 = expected.filter((m) => m.tag !== '0006_phase4d4_post_deploy_sync');

    await assert.rejects(
      async () => {
        await verifyProductionMigrations(async (sql) => {
          if (sql.includes('drizzle.__drizzle_migrations')) {
            return {
              rows: without0006.map((m, i) => ({
                id: i + 1,
                hash: m.hash,
                created_at: String(m.when),
              })),
            };
          }
          return { rows: [] };
        });
      },
      (err: Error) => {
        assert.match(err.message, /\[MIGRATION_VERIFY_FAILED\]/);
        assert.match(err.message, /0006_phase4d4_post_deploy_sync/);
        assert.match(err.message, /NOT applied in drizzle\.__drizzle_migrations/);
        return true;
      }
    );
  });

  it('Missing audit_logs columns from migration 0006: FAIL (even when other tables share column names)', async () => {
    const expected = loadExpectedMigrations();
    assert.equal(REQUIRED_PHASE_4D4_POST_DEPLOY_SYNC_COLUMNS.length, 11);

    // Explicitly remove audit_logs.status and audit_logs.idempotency_key while keeping
    // report_schedules.status in ALL_MOCK_COLUMN_ROWS to prove table-qualified checks.
    const missingTwoCols = ALL_MOCK_COLUMN_ROWS.filter(
      (c) =>
        !(c.table_name === 'audit_logs' && (c.column_name === 'status' || c.column_name === 'idempotency_key'))
    );

    await assert.rejects(
      async () => {
        await verifyProductionMigrations(async (sql) => {
          if (sql.includes('drizzle.__drizzle_migrations')) {
            return {
              rows: expected.map((m, i) => ({
                id: i + 1,
                hash: m.hash,
                created_at: String(m.when),
              })),
            };
          }
          if (sql.includes('to_regclass')) {
            return { rows: [ALL_MOCK_TABLES_ROW] };
          }
          if (sql.includes('information_schema.columns')) {
            return {
              rows: [
                ...missingTwoCols,
                { table_name: 'report_schedules', column_name: 'status' },
              ],
            };
          }
          return { rows: [] };
        });
      },
      (err: Error) => {
        assert.match(err.message, /\[MIGRATION_VERIFY_FAILED\]/);
        assert.match(err.message, /public\.audit_logs\.status/);
        assert.match(err.message, /public\.audit_logs\.idempotency_key/);
        return true;
      }
    );
  });

  it('Missing audit_logs indexes from migration 0006: FAIL', async () => {
    const expected = loadExpectedMigrations();
    assert.equal(REQUIRED_PHASE_4D4_POST_DEPLOY_SYNC_INDEXES.length, 4);

    for (const missingIdx of REQUIRED_PHASE_4D4_POST_DEPLOY_SYNC_INDEXES) {
      await assert.rejects(
        async () => {
          await verifyProductionMigrations(async (sql) => {
            if (sql.includes('drizzle.__drizzle_migrations')) {
              return {
                rows: expected.map((m, i) => ({
                  id: i + 1,
                  hash: m.hash,
                  created_at: String(m.when),
                })),
              };
            }
            if (sql.includes('to_regclass')) {
              return { rows: [ALL_MOCK_TABLES_ROW] };
            }
            if (sql.includes('information_schema.columns')) {
              return { rows: ALL_MOCK_COLUMN_ROWS };
            }
            if (sql.includes('pg_constraint')) {
              return {
                rows: ALL_REQUIRED_FOREIGN_KEYS.map((fk) => ({ constraint_name: fk })),
              };
            }
            if (sql.includes('pg_indexes')) {
              return {
                rows: ALL_REQUIRED_INDEXES.filter((idx) => idx !== missingIdx).map((idx) => ({
                  indexname: idx,
                })),
              };
            }
            return { rows: [] };
          });
        },
        (err: Error) => {
          assert.match(err.message, /\[MIGRATION_VERIFY_FAILED\]/);
          assert.match(err.message, /Missing required index\(es\)/);
          assert.ok(err.message.includes(missingIdx), `Expected error to mention ${missingIdx}`);
          return true;
        }
      );
    }
  });

  it('All expected migration 0006 audit_logs columns and indexes pass verification', async () => {
    const expected = loadExpectedMigrations();

    const report = await verifyProductionMigrations(async (sql) => {
      if (sql.includes('drizzle.__drizzle_migrations')) {
        return {
          rows: expected.map((m, i) => ({
            id: i + 1,
            hash: m.hash,
            created_at: String(m.when),
          })),
        };
      }
      if (sql.includes('to_regclass')) {
        return { rows: [ALL_MOCK_TABLES_ROW] };
      }
      if (sql.includes('information_schema.columns')) {
        return { rows: ALL_MOCK_COLUMN_ROWS };
      }
      if (sql.includes('pg_constraint')) {
        return {
          rows: ALL_REQUIRED_FOREIGN_KEYS.map((fk) => ({ constraint_name: fk })),
        };
      }
      if (sql.includes('pg_indexes')) {
        return {
          rows: ALL_REQUIRED_INDEXES.map((idx) => ({ indexname: idx })),
        };
      }
      return { rows: [] };
    });

    assert.equal(report.verifiedMigrations.length, 7);
    assert.equal(report.verifiedMigrations[6]?.tag, '0006_phase4d4_post_deploy_sync');
    for (const col of REQUIRED_PHASE_4D4_POST_DEPLOY_SYNC_COLUMNS) {
      assert.ok(report.verifiedColumns.includes(`public.audit_logs.${col.column}`));
    }
    for (const idx of REQUIRED_PHASE_4D4_POST_DEPLOY_SYNC_INDEXES) {
      assert.ok(report.verifiedIndexes.includes(idx));
    }
  });
});
