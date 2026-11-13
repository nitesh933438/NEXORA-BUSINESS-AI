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

export const createPool = (): Pool => {
  if (!process.env.SQL_HOST) {
    return {
      totalCount: 1,
      idleCount: 1,
      waitingCount: 0,
      on: () => {},
    } as unknown as Pool;
  }

  if (!global._postgresPool) {
    global._postgresPool = new Pool({
      host: process.env.SQL_HOST,
      user: process.env.SQL_USER,
      password: process.env.SQL_PASSWORD,
      database: process.env.SQL_DB_NAME,
      max: 10,
      connectionTimeoutMillis: 15000,
      idleTimeoutMillis: 20000,
      allowExitOnIdle: true,
      keepAlive: true,
      keepAliveInitialDelayMillis: 5000,
    });

    global._postgresPool.on('error', (err) => {
      const msg = err?.message || '';
      if (
        msg.includes('Connection terminated unexpectedly') ||
        msg.includes('ECONNRESET') ||
        (err as any)?.code === 'ECONNRESET'
      ) {
        console.warn('Database idle connection recycled by host (auto-recovered):', msg);
        return;
      }
      console.error('Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPool;
};

export const db = (
  process.env.SQL_HOST
    ? drizzleNodePg(createPool(), { schema })
    : drizzlePglite(lazyPgliteClient as any, { schema })
) as ReturnType<typeof drizzleNodePg<typeof schema>>;

