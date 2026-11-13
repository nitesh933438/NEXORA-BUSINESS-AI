import * as dotenv from 'dotenv';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

// Ensure environment variables are initialized before creating the database pool in local/dev environments
dotenv.config();

declare global {
  var _postgresPool: Pool | undefined;
}

export const createPool = () => {
  if (!global._postgresPool) {
    const connectionString = process.env.DATABASE_URL;
    const useSsl = process.env.DB_SSL === 'true';
    global._postgresPool = new Pool({
      ...(connectionString
        ? { connectionString }
        : {
            host: process.env.SQL_HOST,
            user: process.env.SQL_USER,
            password: process.env.SQL_PASSWORD,
            database: process.env.SQL_DB_NAME,
          }),
      ...(useSsl ? { ssl: { rejectUnauthorized: true } } : {}),
      max: 10,
      connectionTimeoutMillis: 15000,
      idleTimeoutMillis: 20000,
      allowExitOnIdle: true,
      keepAlive: true,
      keepAliveInitialDelayMillis: 5000,
    });

    global._postgresPool.on('error', (err) => {
      // Cloud SQL Developer edition / serverless proxies periodically recycle idle sockets.
      // pg.Pool automatically discards dead idle clients and replaces them on next query.
      const msg = err?.message || '';
      if (
        msg.includes('Connection terminated unexpectedly') ||
        msg.includes('ECONNRESET') ||
        (err as any)?.code === 'ECONNRESET'
      ) {
        console.warn('Database idle connection recycled by host (auto-recovered):', msg);
        return;
      }
      console.error('Unexpected error on SQL pool client:', err);
    });
  }
  return global._postgresPool;
};

const pool = createPool();

export const db = drizzle(pool, { schema });
