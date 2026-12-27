import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as dotenv from 'dotenv';
import { PGlite } from '@electric-sql/pglite';
import { drizzle as drizzleNodePg } from 'drizzle-orm/node-postgres';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { Pool } from 'pg';
import * as schema from './schema.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

declare global {
  var _postgresPool: Pool | undefined;
  var _pgliteInitPromise: Promise<PGlite> | undefined;
}

async function getInitializedPglite(): Promise<PGlite> {
  if (!global._pgliteInitPromise) {
    global._pgliteInitPromise = (async () => {
      const pg = new PGlite();
      const checkRes = await pg.query<{ reg: string | null }>(
        "SELECT to_regclass('public.users') AS reg"
      );
      if (!checkRes.rows[0]?.reg) {
        const migrationPath = path.resolve(__dirname, '../../drizzle/0000_violet_venus.sql');
        if (fs.existsSync(migrationPath)) {
          const migrationSql = fs.readFileSync(migrationPath, 'utf8');
          await pg.exec(migrationSql);
        }
      }
      const storageCheckRes = await pg.query<{ reg: string | null }>(
        "SELECT to_regclass('public.storage_files') AS reg"
      );
      if (!storageCheckRes.rows[0]?.reg) {
        await pg.exec(`
          CREATE TABLE IF NOT EXISTS "storage_files" (
            "id" serial PRIMARY KEY NOT NULL,
            "organization_id" integer NOT NULL REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action,
            "uploaded_by_user_id" integer REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action,
            "storage_provider" text DEFAULT 'cloudflare-r2' NOT NULL,
            "bucket" text NOT NULL,
            "object_key" text NOT NULL UNIQUE,
            "original_filename" text NOT NULL,
            "mime_type" text NOT NULL,
            "file_size" integer NOT NULL,
            "checksum" text,
            "created_at" timestamp DEFAULT now() NOT NULL,
            "updated_at" timestamp DEFAULT now() NOT NULL,
            "deleted_at" timestamp
          );
          CREATE INDEX IF NOT EXISTS "storage_files_org_idx" ON "storage_files" USING btree ("organization_id");
          CREATE INDEX IF NOT EXISTS "storage_files_key_idx" ON "storage_files" USING btree ("object_key");
        `);
      }

      const transfersCheckRes = await pg.query<{ reg: string | null }>(
        "SELECT to_regclass('public.stock_transfers') AS reg"
      );
      if (!transfersCheckRes.rows[0]?.reg) {
        await pg.exec(`
          CREATE TABLE IF NOT EXISTS "stock_transfers" (
            "id" serial PRIMARY KEY NOT NULL,
            "organization_id" integer NOT NULL REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action,
            "transfer_number" text NOT NULL,
            "from_warehouse_id" integer NOT NULL REFERENCES "public"."warehouses"("id") ON DELETE restrict ON UPDATE no action,
            "to_warehouse_id" integer NOT NULL REFERENCES "public"."warehouses"("id") ON DELETE restrict ON UPDATE no action,
            "status" text DEFAULT 'draft' NOT NULL,
            "carrier_name" text,
            "tracking_number" text,
            "estimated_arrival" text,
            "dispatched_at" timestamp,
            "dispatched_by_email" text,
            "received_at" timestamp,
            "received_by_email" text,
            "notes" text,
            "discrepancy_reason" text,
            "created_at" timestamp DEFAULT now() NOT NULL,
            "updated_at" timestamp DEFAULT now() NOT NULL
          );
          CREATE UNIQUE INDEX IF NOT EXISTS "stock_transfers_org_number_uidx" ON "stock_transfers" USING btree ("organization_id", "transfer_number");
          CREATE INDEX IF NOT EXISTS "stock_transfers_org_idx" ON "stock_transfers" USING btree ("organization_id");
          CREATE INDEX IF NOT EXISTS "stock_transfers_from_wh_idx" ON "stock_transfers" USING btree ("from_warehouse_id");
          CREATE INDEX IF NOT EXISTS "stock_transfers_to_wh_idx" ON "stock_transfers" USING btree ("to_warehouse_id");
          CREATE INDEX IF NOT EXISTS "stock_transfers_status_idx" ON "stock_transfers" USING btree ("status");

          CREATE TABLE IF NOT EXISTS "stock_transfer_items" (
            "id" serial PRIMARY KEY NOT NULL,
            "organization_id" integer NOT NULL REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action,
            "stock_transfer_id" integer NOT NULL REFERENCES "public"."stock_transfers"("id") ON DELETE cascade ON UPDATE no action,
            "product_id" integer NOT NULL REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action,
            "sku" text,
            "product_name" text NOT NULL,
            "requested_quantity" integer DEFAULT 1 NOT NULL,
            "dispatched_quantity" integer DEFAULT 0 NOT NULL,
            "received_quantity" integer DEFAULT 0 NOT NULL,
            "damaged_quantity" integer DEFAULT 0 NOT NULL,
            "unit_cost" numeric(12, 2) DEFAULT '0.00' NOT NULL
          );
          CREATE INDEX IF NOT EXISTS "stock_transfer_items_org_idx" ON "stock_transfer_items" USING btree ("organization_id");
          CREATE INDEX IF NOT EXISTS "stock_transfer_items_transfer_idx" ON "stock_transfer_items" USING btree ("stock_transfer_id");
          CREATE INDEX IF NOT EXISTS "stock_transfer_items_product_idx" ON "stock_transfer_items" USING btree ("product_id");
        `);
      }

      const shiftColCheckRes = await pg.query<{ col: string | null }>(
        "SELECT column_name AS col FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'employees' AND column_name = 'shift_id'"
      );
      const attUidxCheckRes = await pg.query<{ idx: string | null }>(
        "SELECT indexname AS idx FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'attendance_org_emp_date_uidx'"
      );
      if (!shiftColCheckRes.rows[0]?.col || !attUidxCheckRes.rows[0]?.idx) {
        const migration0003Path = path.resolve(
          __dirname,
          '../../drizzle/0003_attendance_shift_uniqueness.sql'
        );
        if (fs.existsSync(migration0003Path)) {
          const migration0003Sql = fs.readFileSync(migration0003Path, 'utf8');
          for (const stmt of migration0003Sql.split('--> statement-breakpoint')) {
            if (stmt.trim()) {
              await pg.exec(stmt);
            }
          }
        }
      }

      const auditColCheckRes = await pg.query<{ col: string | null }>(
        "SELECT column_name AS col FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'audit_logs' AND column_name = 'action_category'"
      );
      if (!auditColCheckRes.rows[0]?.col) {
        await pg.exec(`
          ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "actor_name" text;
          ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "action_category" text DEFAULT 'general' NOT NULL;
          ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "description" text;
          ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "old_values" jsonb;
          ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "new_values" jsonb;
          ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "request_id" text;
          ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "source" text DEFAULT 'user' NOT NULL;
          ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "ip_address" text;
          ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "user_agent" text;
          ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "status" text DEFAULT 'success' NOT NULL;
          ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "idempotency_key" text;

          CREATE INDEX IF NOT EXISTS "audit_logs_org_action_idx" ON "audit_logs" USING btree ("organization_id", "action");
          CREATE INDEX IF NOT EXISTS "audit_logs_org_entity_idx" ON "audit_logs" USING btree ("organization_id", "entity_type", "entity_id");
          CREATE INDEX IF NOT EXISTS "audit_logs_org_category_idx" ON "audit_logs" USING btree ("organization_id", "action_category");
          CREATE UNIQUE INDEX IF NOT EXISTS "audit_logs_org_idempotency_uidx" ON "audit_logs" USING btree ("organization_id", "idempotency_key");
        `);
      }

      const reportSchedulesCheckRes = await pg.query<{ reg: string | null }>(
        "SELECT to_regclass('public.report_schedules') AS reg"
      );
      if (!reportSchedulesCheckRes.rows[0]?.reg) {
        await pg.exec(`
          ALTER TABLE "saved_reports" ADD COLUMN IF NOT EXISTS "report_type" text DEFAULT 'sales' NOT NULL;
          ALTER TABLE "saved_reports" ADD COLUMN IF NOT EXISTS "description" text;
          ALTER TABLE "saved_reports" ADD COLUMN IF NOT EXISTS "is_favorite" boolean DEFAULT false NOT NULL;
          ALTER TABLE "saved_reports" ADD COLUMN IF NOT EXISTS "updated_at" timestamp DEFAULT now() NOT NULL;
          CREATE INDEX IF NOT EXISTS "saved_reports_org_type_idx" ON "saved_reports" USING btree ("organization_id", "report_type");

          CREATE TABLE IF NOT EXISTS "report_schedules" (
            "id" serial PRIMARY KEY NOT NULL,
            "organization_id" integer NOT NULL REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action,
            "saved_report_id" integer REFERENCES "public"."saved_reports"("id") ON DELETE set null ON UPDATE no action,
            "created_by_user_id" integer REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action,
            "created_by_email" text,
            "name" text NOT NULL,
            "report_type" text NOT NULL,
            "category" text DEFAULT 'financial' NOT NULL,
            "config_json" text DEFAULT '{}' NOT NULL,
            "frequency" text NOT NULL,
            "interval_days" integer DEFAULT 1 NOT NULL,
            "day_of_week" integer,
            "day_of_month" integer,
            "scheduled_time" text DEFAULT '09:00' NOT NULL,
            "timezone" text DEFAULT 'UTC' NOT NULL,
            "export_format" text DEFAULT 'csv' NOT NULL,
            "recipients_json" text DEFAULT '[]' NOT NULL,
            "status" text DEFAULT 'active' NOT NULL,
            "last_run_at" timestamp,
            "next_run_at" timestamp,
            "last_status" text DEFAULT 'pending' NOT NULL,
            "last_error_summary" text,
            "consecutive_failures" integer DEFAULT 0 NOT NULL,
            "locked_until" timestamp,
            "created_at" timestamp DEFAULT now() NOT NULL,
            "updated_at" timestamp DEFAULT now() NOT NULL
          );
          CREATE INDEX IF NOT EXISTS "report_schedules_org_idx" ON "report_schedules" USING btree ("organization_id");
          CREATE INDEX IF NOT EXISTS "report_schedules_org_status_next_idx" ON "report_schedules" USING btree ("organization_id", "status", "next_run_at");
          CREATE INDEX IF NOT EXISTS "report_schedules_status_next_idx" ON "report_schedules" USING btree ("status", "next_run_at");

          CREATE TABLE IF NOT EXISTS "report_executions" (
            "id" serial PRIMARY KEY NOT NULL,
            "organization_id" integer NOT NULL REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action,
            "schedule_id" integer REFERENCES "public"."report_schedules"("id") ON DELETE set null ON UPDATE no action,
            "saved_report_id" integer REFERENCES "public"."saved_reports"("id") ON DELETE set null ON UPDATE no action,
            "triggered_by_user_id" integer REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action,
            "trigger_source" text DEFAULT 'scheduled' NOT NULL,
            "report_name" text NOT NULL,
            "report_type" text NOT NULL,
            "export_format" text DEFAULT 'csv' NOT NULL,
            "status" text DEFAULT 'running' NOT NULL,
            "row_count" integer DEFAULT 0 NOT NULL,
            "file_size_bytes" integer DEFAULT 0 NOT NULL,
            "duration_ms" integer DEFAULT 0 NOT NULL,
            "recipient_count" integer DEFAULT 0 NOT NULL,
            "delivered_count" integer DEFAULT 0 NOT NULL,
            "retry_count" integer DEFAULT 0 NOT NULL,
            "error_summary" text,
            "artifact_content" text,
            "artifact_expires_at" timestamp,
            "recipients_snapshot_json" text DEFAULT '[]' NOT NULL,
            "summary_json" text,
            "idempotency_key" text,
            "started_at" timestamp DEFAULT now() NOT NULL,
            "completed_at" timestamp
          );
          CREATE INDEX IF NOT EXISTS "report_executions_org_idx" ON "report_executions" USING btree ("organization_id");
          CREATE INDEX IF NOT EXISTS "report_executions_schedule_idx" ON "report_executions" USING btree ("schedule_id");
          CREATE INDEX IF NOT EXISTS "report_executions_org_started_idx" ON "report_executions" USING btree ("organization_id", "started_at");
          CREATE UNIQUE INDEX IF NOT EXISTS "report_executions_org_idemp_uidx" ON "report_executions" USING btree ("organization_id", "idempotency_key");
        `);
      } else {
        await pg.exec(`
          ALTER TABLE "report_executions" ADD COLUMN IF NOT EXISTS "artifact_expires_at" timestamp;
          ALTER TABLE "report_executions" ADD COLUMN IF NOT EXISTS "recipients_snapshot_json" text DEFAULT '[]' NOT NULL;
        `);
      }

      const hardeningCheckRes = await pg.query<{ reg: string | null }>(
        "SELECT to_regclass('public.account_deletion_requests') AS reg"
      );
      if (!hardeningCheckRes.rows[0]?.reg) {
        const migration0005Path = path.resolve(
          __dirname,
          '../../drizzle/0005_phase5a1_hardening.sql'
        );
        if (fs.existsSync(migration0005Path)) {
          const migration0005Sql = fs.readFileSync(migration0005Path, 'utf8');
          for (const stmt of migration0005Sql.split('--> statement-breakpoint')) {
            if (stmt.trim()) {
              await pg.exec(stmt);
            }
          }
        }
      }
      return pg;
    })();
  }
  return global._pgliteInitPromise;
}

const lazyPgliteClient = {
  async query(queryString: string, params?: any[], options?: any) {
    const pg = await getInitializedPglite();
    return pg.query(queryString, params, options);
  },
  async exec(queryString: string, options?: any) {
    const pg = await getInitializedPglite();
    return pg.exec(queryString, options);
  },
  async transaction(cb: (tx: any) => Promise<any>) {
    const pg = await getInitializedPglite();
    return pg.transaction(cb);
  },
};

const DEFAULT_POOL_OPTIONS = {
  max: 10,
  connectionTimeoutMillis: 15000,
  idleTimeoutMillis: 20000,
  allowExitOnIdle: true,
  keepAlive: true,
  keepAliveInitialDelayMillis: 5000,
} as const;

export function parseDbSslFlag(rawValue: unknown): boolean | undefined {
  if (rawValue === undefined || rawValue === null) return undefined;
  if (typeof rawValue === 'boolean') return rawValue;
  const normalized = String(rawValue).trim().toLowerCase();
  if (normalized === '') return undefined;
  if (['true', '1', 'yes', 'on', 'require'].includes(normalized)) return true;
  if (['false', '0', 'no', 'off', 'disable'].includes(normalized)) return false;
  throw new Error(
    'Invalid DB_SSL configuration: expected a boolean value (true, false, 1, or 0).'
  );
}

export function isLocalPostgresTarget(hostOrUrl?: string): boolean {
  if (!hostOrUrl) return true;
  const trimmed = hostOrUrl.trim();
  if (!trimmed) return true;

  // Unix domain socket paths (e.g. /var/run/postgresql or /cloudsql/...)
  if (trimmed.startsWith('/')) return true;

  let hostname = trimmed.toLowerCase();
  if (trimmed.startsWith('postgres://') || trimmed.startsWith('postgresql://')) {
    try {
      const parsed = new URL(trimmed);
      const socketHostParam = parsed.searchParams.get('host');
      if (socketHostParam && socketHostParam.startsWith('/')) {
        return true;
      }
      hostname = (parsed.hostname || '').toLowerCase();
      if (hostname.startsWith('[') && hostname.endsWith(']')) {
        hostname = hostname.slice(1, -1);
      }
    } catch {
      return false;
    }
  } else {
    // Strip optional port if host:port was supplied in SQL_HOST, preserving IPv6 literals like ::1
    if (hostname.startsWith('[') && hostname.includes(']')) {
      hostname = hostname.slice(1, hostname.indexOf(']'));
    } else if (
      hostname.includes(':') &&
      hostname.indexOf(':') === hostname.lastIndexOf(':')
    ) {
      hostname = hostname.split(':')[0];
    }
  }

  return (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '::1' ||
    hostname === '0:0:0:0:0:0:0:1' ||
    hostname === '0.0.0.0' ||
    hostname === 'postgres' ||
    hostname === 'host.docker.internal' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  );
}

export function resolveDbSslConfig(
  env: NodeJS.ProcessEnv = process.env,
  targetHostOrUrl?: string
): boolean {
  const explicitSsl = parseDbSslFlag(env.DB_SSL);
  if (explicitSsl !== undefined) {
    return explicitSsl;
  }

  if (targetHostOrUrl) {
    const trimmed = targetHostOrUrl.trim();
    if (trimmed.startsWith('postgres://') || trimmed.startsWith('postgresql://')) {
      try {
        const parsed = new URL(trimmed);
        const sslMode = parsed.searchParams.get('sslmode')?.toLowerCase();
        const sslParam = parsed.searchParams.get('ssl');
        if (sslMode === 'disable') return false;
        if (
          sslMode === 'require' ||
          sslMode === 'verify-ca' ||
          sslMode === 'verify-full' ||
          sslMode === 'prefer'
        ) {
          return true;
        }
        const parsedSslParam = parseDbSslFlag(sslParam ?? undefined);
        if (parsedSslParam !== undefined) return parsedSslParam;
      } catch {
        // Handled by URL validation in resolvePoolConfig
      }
    }
  }

  // Never enable SSL blindly for local PostgreSQL instances or Unix sockets
  if (isLocalPostgresTarget(targetHostOrUrl)) {
    return false;
  }

  // Do not disable SSL blindly for remote production PostgreSQL connections
  if ((env.NODE_ENV || '').toLowerCase() === 'production') {
    return true;
  }

  return false;
}

export function hasExternalPostgresConfig(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.DATABASE_URL?.trim() || env.SQL_HOST?.trim());
}

export function assertProductionDatabaseConfig(env: NodeJS.ProcessEnv = process.env): void {
  const isProduction = (env.NODE_ENV || '').trim().toLowerCase() === 'production';
  if (isProduction && !hasExternalPostgresConfig(env)) {
    throw new Error(
      'FATAL: External PostgreSQL configuration (DATABASE_URL or SQL_HOST) is required when NODE_ENV=production. Refusing to fall back to in-memory PGlite.'
    );
  }
}

export function resolvePoolConfig(env: NodeJS.ProcessEnv = process.env): Record<string, any> | null {
  const connectionString = env.DATABASE_URL?.trim();
  const sqlHost = env.SQL_HOST?.trim();

  if (!connectionString && !sqlHost) {
    assertProductionDatabaseConfig(env);
    return null;
  }

  if (connectionString) {
    if (
      !connectionString.startsWith('postgres://') &&
      !connectionString.startsWith('postgresql://')
    ) {
      throw new Error(
        'Invalid DATABASE_URL configuration: connection string must start with postgres:// or postgresql://.'
      );
    }

    const ssl = resolveDbSslConfig(env, connectionString);
    return {
      connectionString,
      ssl,
      ...DEFAULT_POOL_OPTIONS,
    };
  }

  const user = env.SQL_USER?.trim();
  const password = env.SQL_PASSWORD;
  const database = env.SQL_DB_NAME?.trim();

  if (!user || password === undefined || password === '' || !database) {
    throw new Error(
      'Incomplete PostgreSQL configuration: SQL_USER, SQL_PASSWORD, and SQL_DB_NAME are required when SQL_HOST is set without DATABASE_URL.'
    );
  }

  let port: number | undefined;
  if (env.SQL_PORT !== undefined && env.SQL_PORT.trim() !== '') {
    const parsedPort = Number(env.SQL_PORT.trim());
    if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
      throw new Error('Invalid SQL_PORT configuration: expected an integer between 1 and 65535.');
    }
    port = parsedPort;
  }

  const ssl = resolveDbSslConfig(env, sqlHost);
  return {
    host: sqlHost,
    ...(port !== undefined ? { port } : {}),
    user,
    password,
    database,
    ssl,
    ...DEFAULT_POOL_OPTIONS,
  };
}

function redactConnectionSecrets(message: string): string {
  return message.replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, '[REDACTED_DATABASE_URL]');
}

export const createPool = (env: NodeJS.ProcessEnv = process.env): Pool => {
  const poolConfig = resolvePoolConfig(env);
  if (!poolConfig) {
    return {
      totalCount: 1,
      idleCount: 1,
      waitingCount: 0,
      on: () => {},
    } as unknown as Pool;
  }

  if (env !== process.env) {
    return new Pool(poolConfig);
  }

  if (!global._postgresPool) {
    global._postgresPool = new Pool(poolConfig);

    global._postgresPool.on('error', (err) => {
      const safeMsg = redactConnectionSecrets(err?.message || 'Unknown pool error');
      const code = (err as any)?.code;
      if (
        safeMsg.includes('Connection terminated unexpectedly') ||
        safeMsg.includes('ECONNRESET') ||
        code === 'ECONNRESET'
      ) {
        console.warn('Database idle connection recycled by host (auto-recovered):', safeMsg);
        return;
      }
      console.error('Unexpected error on idle SQL pool client:', {
        message: safeMsg,
        code: code || 'UNKNOWN',
      });
    });
  }
  return global._postgresPool;
};



assertProductionDatabaseConfig(process.env);
const hasDbConfig = hasExternalPostgresConfig(process.env);

export const db = (
  hasDbConfig
    ? drizzleNodePg(createPool(), { schema })
    : drizzlePglite(lazyPgliteClient as any, { schema })
) as ReturnType<typeof drizzleNodePg<typeof schema>>;

let additiveSchemaReconcilePromise: Promise<void> | null = null;

/**
 * Ensures non-destructive, strictly additive columns and tables required by
 * Phase 3B, 4C-3.1, 4D-3 (audit_logs), and 4D-4 (saved_reports, report_schedules,
 * report_executions) exist on external PostgreSQL (e.g. Render + Neon) so
 * /api/organizations/:orgId/bundle never throws 500 on missing additive columns.
 */
export async function ensureAdditiveSchemaReconciled(options?: { force?: boolean }): Promise<void> {
  if (!hasExternalPostgresConfig(process.env)) {
    return;
  }
  if (options?.force) {
    additiveSchemaReconcilePromise = null;
  }
  if (!additiveSchemaReconcilePromise) {
    additiveSchemaReconcilePromise = (async () => {
      const pool = createPool();
      if (typeof pool.query !== 'function') return;
      try {
        await pool.query(`
          ALTER TABLE "employees" ADD COLUMN IF NOT EXISTS "shift_id" integer;
          ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "actor_name" text;
          ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "action_category" text DEFAULT 'general' NOT NULL;
          ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "description" text;
          ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "old_values" jsonb;
          ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "new_values" jsonb;
          ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "request_id" text;
          ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "source" text DEFAULT 'user' NOT NULL;
          ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "ip_address" text;
          ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "user_agent" text;
          ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "status" text DEFAULT 'success' NOT NULL;
          ALTER TABLE "audit_logs" ADD COLUMN IF NOT EXISTS "idempotency_key" text;
          CREATE INDEX IF NOT EXISTS "audit_logs_org_action_idx" ON "audit_logs" USING btree ("organization_id", "action");
          CREATE INDEX IF NOT EXISTS "audit_logs_org_entity_idx" ON "audit_logs" USING btree ("organization_id", "entity_type", "entity_id");
          CREATE INDEX IF NOT EXISTS "audit_logs_org_category_idx" ON "audit_logs" USING btree ("organization_id", "action_category");
          CREATE UNIQUE INDEX IF NOT EXISTS "audit_logs_org_idempotency_uidx" ON "audit_logs" USING btree ("organization_id", "idempotency_key");

          ALTER TABLE "saved_reports" ADD COLUMN IF NOT EXISTS "report_type" text DEFAULT 'sales' NOT NULL;
          ALTER TABLE "saved_reports" ADD COLUMN IF NOT EXISTS "description" text;
          ALTER TABLE "saved_reports" ADD COLUMN IF NOT EXISTS "is_favorite" boolean DEFAULT false NOT NULL;
          ALTER TABLE "saved_reports" ADD COLUMN IF NOT EXISTS "updated_at" timestamp DEFAULT now() NOT NULL;
          CREATE INDEX IF NOT EXISTS "saved_reports_org_type_idx" ON "saved_reports" USING btree ("organization_id", "report_type");

          CREATE TABLE IF NOT EXISTS "stock_transfers" (
            "id" serial PRIMARY KEY NOT NULL,
            "organization_id" integer NOT NULL REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action,
            "transfer_number" text NOT NULL,
            "from_warehouse_id" integer NOT NULL REFERENCES "public"."warehouses"("id") ON DELETE restrict ON UPDATE no action,
            "to_warehouse_id" integer NOT NULL REFERENCES "public"."warehouses"("id") ON DELETE restrict ON UPDATE no action,
            "status" text DEFAULT 'draft' NOT NULL,
            "carrier_name" text,
            "tracking_number" text,
            "estimated_arrival" text,
            "dispatched_at" timestamp,
            "dispatched_by_email" text,
            "received_at" timestamp,
            "received_by_email" text,
            "notes" text,
            "discrepancy_reason" text,
            "created_at" timestamp DEFAULT now() NOT NULL,
            "updated_at" timestamp DEFAULT now() NOT NULL
          );
          CREATE TABLE IF NOT EXISTS "stock_transfer_items" (
            "id" serial PRIMARY KEY NOT NULL,
            "organization_id" integer NOT NULL REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action,
            "stock_transfer_id" integer NOT NULL REFERENCES "public"."stock_transfers"("id") ON DELETE cascade ON UPDATE no action,
            "product_id" integer NOT NULL REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action,
            "sku" text,
            "product_name" text NOT NULL,
            "requested_quantity" integer DEFAULT 1 NOT NULL,
            "dispatched_quantity" integer DEFAULT 0 NOT NULL,
            "received_quantity" integer DEFAULT 0 NOT NULL,
            "damaged_quantity" integer DEFAULT 0 NOT NULL,
            "unit_cost" numeric(12, 2) DEFAULT '0.00' NOT NULL
          );

          CREATE TABLE IF NOT EXISTS "report_schedules" (
            "id" serial PRIMARY KEY NOT NULL,
            "organization_id" integer NOT NULL REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action,
            "saved_report_id" integer REFERENCES "public"."saved_reports"("id") ON DELETE set null ON UPDATE no action,
            "created_by_user_id" integer REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action,
            "created_by_email" text,
            "name" text NOT NULL,
            "report_type" text NOT NULL,
            "category" text DEFAULT 'financial' NOT NULL,
            "config_json" text DEFAULT '{}' NOT NULL,
            "frequency" text NOT NULL,
            "interval_days" integer DEFAULT 1 NOT NULL,
            "day_of_week" integer,
            "day_of_month" integer,
            "scheduled_time" text DEFAULT '09:00' NOT NULL,
            "timezone" text DEFAULT 'UTC' NOT NULL,
            "export_format" text DEFAULT 'csv' NOT NULL,
            "recipients_json" text DEFAULT '[]' NOT NULL,
            "status" text DEFAULT 'active' NOT NULL,
            "last_run_at" timestamp,
            "next_run_at" timestamp,
            "last_status" text DEFAULT 'pending' NOT NULL,
            "last_error_summary" text,
            "consecutive_failures" integer DEFAULT 0 NOT NULL,
            "locked_until" timestamp,
            "created_at" timestamp DEFAULT now() NOT NULL,
            "updated_at" timestamp DEFAULT now() NOT NULL
          );
          CREATE TABLE IF NOT EXISTS "report_executions" (
            "id" serial PRIMARY KEY NOT NULL,
            "organization_id" integer NOT NULL REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action,
            "schedule_id" integer REFERENCES "public"."report_schedules"("id") ON DELETE set null ON UPDATE no action,
            "saved_report_id" integer REFERENCES "public"."saved_reports"("id") ON DELETE set null ON UPDATE no action,
            "triggered_by_user_id" integer REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action,
            "trigger_source" text DEFAULT 'scheduled' NOT NULL,
            "report_name" text NOT NULL,
            "report_type" text NOT NULL,
            "export_format" text DEFAULT 'csv' NOT NULL,
            "status" text DEFAULT 'running' NOT NULL,
            "row_count" integer DEFAULT 0 NOT NULL,
            "file_size_bytes" integer DEFAULT 0 NOT NULL,
            "duration_ms" integer DEFAULT 0 NOT NULL,
            "recipient_count" integer DEFAULT 0 NOT NULL,
            "delivered_count" integer DEFAULT 0 NOT NULL,
            "retry_count" integer DEFAULT 0 NOT NULL,
            "error_summary" text,
            "artifact_content" text,
            "artifact_expires_at" timestamp,
            "recipients_snapshot_json" text DEFAULT '[]' NOT NULL,
            "summary_json" text,
            "idempotency_key" text,
            "started_at" timestamp DEFAULT now() NOT NULL,
            "completed_at" timestamp
          );
          ALTER TABLE "report_executions" ADD COLUMN IF NOT EXISTS "artifact_expires_at" timestamp;
          ALTER TABLE "report_executions" ADD COLUMN IF NOT EXISTS "recipients_snapshot_json" text DEFAULT '[]' NOT NULL;

          CREATE TABLE IF NOT EXISTS "rate_limit_buckets" (
            "bucket_key" text PRIMARY KEY NOT NULL,
            "scope" text NOT NULL,
            "hit_count" integer DEFAULT 1 NOT NULL,
            "window_start" timestamp NOT NULL,
            "expires_at" timestamp NOT NULL,
            "updated_at" timestamp DEFAULT now() NOT NULL
          );
          CREATE INDEX IF NOT EXISTS "rate_limit_buckets_expires_at_idx" ON "rate_limit_buckets" USING btree ("expires_at");
          CREATE INDEX IF NOT EXISTS "rate_limit_buckets_scope_idx" ON "rate_limit_buckets" USING btree ("scope");

          CREATE TABLE IF NOT EXISTS "idempotency_keys" (
            "id" serial PRIMARY KEY NOT NULL,
            "namespace" text NOT NULL,
            "actor_scope" text NOT NULL,
            "organization_id" integer CONSTRAINT "idempotency_keys_org_fk" REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action,
            "organization_scope" text DEFAULT 'global' NOT NULL,
            "idempotency_key" text NOT NULL,
            "request_hash" text,
            "status" text DEFAULT 'in_progress' NOT NULL,
            "http_status" integer,
            "response_json" text,
            "error_code" text,
            "error_message" text,
            "locked_until" timestamp NOT NULL,
            "expires_at" timestamp NOT NULL,
            "created_at" timestamp DEFAULT now() NOT NULL,
            "updated_at" timestamp DEFAULT now() NOT NULL
          );
          CREATE UNIQUE INDEX IF NOT EXISTS "idempotency_keys_scope_key_uidx" ON "idempotency_keys" USING btree ("namespace", "actor_scope", "organization_scope", "idempotency_key");
          CREATE INDEX IF NOT EXISTS "idempotency_keys_expires_at_idx" ON "idempotency_keys" USING btree ("expires_at");
          CREATE INDEX IF NOT EXISTS "idempotency_keys_status_lock_idx" ON "idempotency_keys" USING btree ("status", "locked_until");

          CREATE TABLE IF NOT EXISTS "account_deletion_requests" (
            "id" serial PRIMARY KEY NOT NULL,
            "request_id" text NOT NULL,
            "target_user_id" integer NOT NULL CONSTRAINT "acct_del_req_target_user_fk" REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action,
            "target_uid" text NOT NULL,
            "target_email" text NOT NULL,
            "target_organization_id" integer CONSTRAINT "acct_del_req_target_org_fk" REFERENCES "public"."organizations"("id") ON DELETE set null ON UPDATE no action,
            "scope" text DEFAULT 'account_and_personal_data' NOT NULL,
            "status" text DEFAULT 'pending_review' NOT NULL,
            "reason" text NOT NULL,
            "confirmation_phrase" text NOT NULL,
            "ownership_transfer_to_user_id" integer CONSTRAINT "acct_del_req_transfer_user_fk" REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action,
            "close_organization" boolean DEFAULT false NOT NULL,
            "estimated_review_days" integer DEFAULT 30 NOT NULL,
            "retention_notice" text NOT NULL,
            "reviewed_by_user_id" integer CONSTRAINT "acct_del_req_reviewed_by_fk" REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action,
            "reviewed_by_email" text,
            "reviewed_at" timestamp,
            "review_notes" text,
            "executed_by_user_id" integer CONSTRAINT "acct_del_req_executed_by_fk" REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action,
            "executed_by_email" text,
            "executed_at" timestamp,
            "firebase_deletion_status" text DEFAULT 'not_attempted' NOT NULL,
            "firebase_deletion_error" text,
            "storage_deletion_summary_json" text,
            "execution_result_json" text,
            "created_at" timestamp DEFAULT now() NOT NULL,
            "updated_at" timestamp DEFAULT now() NOT NULL
          );
          CREATE UNIQUE INDEX IF NOT EXISTS "account_deletion_requests_req_id_uidx" ON "account_deletion_requests" USING btree ("request_id");
          CREATE INDEX IF NOT EXISTS "account_deletion_requests_user_status_idx" ON "account_deletion_requests" USING btree ("target_user_id", "status");
          CREATE INDEX IF NOT EXISTS "account_deletion_requests_org_status_idx" ON "account_deletion_requests" USING btree ("target_organization_id", "status");
          CREATE INDEX IF NOT EXISTS "account_deletion_requests_status_created_idx" ON "account_deletion_requests" USING btree ("status", "created_at");
        `);
      } catch (err) {
        additiveSchemaReconcilePromise = null;
        console.warn(
          '[SCHEMA_RECONCILE_WARN]',
          redactConnectionSecrets(err instanceof Error ? err.message : String(err))
        );
      }
    })();
  }
  await additiveSchemaReconcilePromise;
}


