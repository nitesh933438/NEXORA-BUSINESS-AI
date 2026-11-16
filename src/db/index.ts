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

export function resolvePoolConfig(env: NodeJS.ProcessEnv = process.env): Record<string, any> | null {
  const connectionString = env.DATABASE_URL?.trim();
  const sqlHost = env.SQL_HOST?.trim();

  if (!connectionString && !sqlHost) {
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

export const db = (
  hasExternalPostgresConfig(process.env)
    ? drizzleNodePg(createPool(), { schema })
    : drizzlePglite(lazyPgliteClient as any, { schema })
) as ReturnType<typeof drizzleNodePg<typeof schema>>;


