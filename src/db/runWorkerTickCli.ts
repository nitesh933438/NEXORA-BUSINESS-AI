import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPool, hasExternalPostgresConfig } from './index.ts';
import {
  DEFAULT_STALE_LOCK_THRESHOLD_SECONDS,
  DEFAULT_WORKER_TICK_BUDGET_MS,
  DEFAULT_WORKER_TICK_MAX_JOBS,
  runBoundedWorkerTick,
} from './phase7AutomationEngine.ts';
import { sanitizeVerificationError } from './verifyProductionMigrations.ts';

/**
 * Dedicated one-shot worker CLI entry point for running a single bounded
 * automation + scheduled reporting tick against PostgreSQL (e.g. Render one-off
 * job, Render Cron Job, or external CLI scheduler).
 *
 * Prints strictly sanitized aggregate counters (zero tenant IDs, payloads, or secrets).
 */
export async function runWorkerTickCli(): Promise<void> {
  try {
    const result = await runBoundedWorkerTick({
      maxJobs: DEFAULT_WORKER_TICK_MAX_JOBS,
      maxDurationMs: DEFAULT_WORKER_TICK_BUDGET_MS,
      staleThresholdSeconds: DEFAULT_STALE_LOCK_THRESHOLD_SECONDS,
      workerId: `cli-tick-${process.pid}`,
    });

    console.log(
      `[WORKER_TICK_OK] ${JSON.stringify({
        status: result.status,
        startedAt: result.startedAt,
        finishedAt: result.finishedAt,
        durationMs: result.durationMs,
        staleRecovery: result.staleRecovery,
        scheduleEvaluation: result.scheduleEvaluation,
        reportScheduling: result.reportScheduling,
        queue: result.queue,
      })}`
    );
  } catch (err) {
    console.error(
      `[WORKER_TICK_FAILED] ${sanitizeVerificationError(err, process.env.DATABASE_URL)}`
    );
    process.exitCode = 1;
  } finally {
    if (hasExternalPostgresConfig(process.env)) {
      try {
        const pool = createPool();
        if (typeof pool.end === 'function') {
          await pool.end();
        }
      } catch {
        // Ignore pool shutdown error on CLI exit
      }
    }
  }
}

const isDirectExecution =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  void runWorkerTickCli();
}
