/**
 * Phase 5E.2 — Hardened Automated Historical Migration 0004 Recovery CLI
 *
 * Usage in a Git-connected checkout (PowerShell or Bash):
 *   npm run db:recover-0004
 *   -- or --
 *   npx tsx src/db/recoverMigration0004Cli.ts --from-file /path/to/recovered_0004.sql
 *   npx tsx src/db/recoverMigration0004Cli.ts --from-file=/path/to/recovered_0004.sql
 *
 * Security & Safety Guarantees:
 * 1. Strictly pinned to KNOWN_MIGRATION_0004_PRODUCTION_RECORDED_HASH
 *    (`06a132670183d60d64b5db751cb2b06c824e0b2b3b50af43d0e3f58fe9a3dc3a`).
 *    Arbitrary `--target-hash` overrides are rejected.
 * 2. Supports both `--from-file <path>` and `--from-file=<path>`.
 * 3. Supports Git worktrees via `git rev-parse --git-dir` and scans all branches, tags,
 *    and reflogs (`git log --all --reflog --full-history --follow`).
 * 4. Evaluates every commit in history and rejects ambiguous candidates if distinct
 *    byte payloads or conflicting variants match.
 * 5. Never connects to any database or executes SQL against production.
 */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applyVerifiedMigration0004Recovery,
  KNOWN_MIGRATION_0004_PRODUCTION_RECORDED_HASH,
  KNOWN_MIGRATION_0004_TAG,
  type Migration0004RecoveryExecutionResult,
} from './verifyProductionMigrations.ts';

const GIT_MAX_BUFFER_BYTES = 16 * 1024 * 1024;

export interface ParsedRecoveryCliArgs {
  fromFilePath: string | null;
}

export interface HistoricalGitBlobCandidate {
  commitSha: string;
  variant: 'raw' | 'lf' | 'crlf';
  buffer: Buffer;
}

export interface SelectedHistoricalCandidate {
  commitShas: string[];
  variant: 'raw' | 'lf' | 'crlf';
  buffer: Buffer;
  hash: string;
}

/**
 * Parses CLI arguments for `recoverMigration0004Cli.ts`.
 * - Supports both `--from-file <path>` and `--from-file=<path>`.
 * - Explicitly rejects `--target-hash` or `--target-hash=<hash>` overrides.
 * - Rejects unknown flags or missing argument values.
 */
export function parseRecoveryCliArgs(argv: string[]): ParsedRecoveryCliArgs {
  let fromFilePath: string | null = null;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') continue;

    if (arg === '--target-hash' || arg.startsWith('--target-hash=')) {
      throw new Error(
        `[MIGRATION_RECOVERY_ABORTED] Arbitrary --target-hash override is forbidden. Recovery is strictly pinned to production hash ${KNOWN_MIGRATION_0004_PRODUCTION_RECORDED_HASH}.`
      );
    }

    if (arg === '--from-file') {
      const nextVal = argv[i + 1];
      if (!nextVal || nextVal.startsWith('--')) {
        throw new Error(
          '[MIGRATION_RECOVERY_ABORTED] Missing file path after --from-file flag.'
        );
      }
      if (fromFilePath !== null) {
        throw new Error(
          '[MIGRATION_RECOVERY_ABORTED] Duplicate --from-file flag provided.'
        );
      }
      fromFilePath = nextVal.trim();
      i++;
      continue;
    }

    if (arg.startsWith('--from-file=')) {
      const val = arg.slice('--from-file='.length).trim();
      if (!val) {
        throw new Error(
          '[MIGRATION_RECOVERY_ABORTED] Empty file path in --from-file=<path> flag.'
        );
      }
      if (fromFilePath !== null) {
        throw new Error(
          '[MIGRATION_RECOVERY_ABORTED] Duplicate --from-file flag provided.'
        );
      }
      fromFilePath = val;
      continue;
    }

    throw new Error(
      `[MIGRATION_RECOVERY_ABORTED] Unknown or unsupported CLI argument: "${arg}".`
    );
  }

  return { fromFilePath };
}

/**
 * Evaluates all historical Git blob candidates against the pinned target SHA-256
 * and rejects ambiguous candidates (e.g., if multiple matching candidates contain different
 * raw bytes or conflicting line-ending variants).
 */
export function selectUnambiguousHistoricalCandidate(
  candidates: HistoricalGitBlobCandidate[],
  targetHash: string = KNOWN_MIGRATION_0004_PRODUCTION_RECORDED_HASH
): SelectedHistoricalCandidate {
  const normalizedTarget = targetHash.trim().toLowerCase();

  const matching: Array<HistoricalGitBlobCandidate & { hash: string }> = [];
  for (const c of candidates) {
    const hash = crypto.createHash('sha256').update(c.buffer).digest('hex');
    if (hash === normalizedTarget) {
      matching.push({ ...c, hash });
    }
  }

  if (matching.length === 0) {
    throw new Error(
      `[MIGRATION_RECOVERY_FAILED] Zero historical Git candidates matched required SHA-256 ${normalizedTarget}.`
    );
  }

  const first = matching[0];
  const commitShas: string[] = [];
  const seenCommits = new Set<string>();

  for (const item of matching) {
    if (!first.buffer.equals(item.buffer) || item.variant !== first.variant) {
      const summary = matching.map((m) => `${m.commitSha}(${m.variant}:${m.buffer.byteLength}B)`).join(', ');
      throw new Error(
        `[MIGRATION_RECOVERY_ABORTED] Ambiguous historical migration candidates detected: conflicting byte payloads or variants across commits [${summary}].`
      );
    }
    if (!seenCommits.has(item.commitSha)) {
      seenCommits.add(item.commitSha);
      commitShas.push(item.commitSha);
    }
  }

  return {
    commitShas,
    variant: first.variant,
    buffer: Buffer.from(first.buffer),
    hash: first.hash,
  };
}

/**
 * Verifies a Git repository or worktree exists via `git rev-parse --git-dir`,
 * scans all commits across branches, tags, and reflogs (`--all --reflog --full-history --follow`),
 * and selects the single unambiguous historical blob matching `KNOWN_MIGRATION_0004_PRODUCTION_RECORDED_HASH`.
 */
export function scanGitHistoryForMigration0004(
  cwd: string = process.cwd(),
  targetHash: string = KNOWN_MIGRATION_0004_PRODUCTION_RECORDED_HASH
): SelectedHistoricalCandidate {
  try {
    const gitDirOut = execFileSync('git', ['rev-parse', '--git-dir'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
    if (!gitDirOut) {
      throw new Error('Empty git-dir output');
    }
  } catch {
    throw new Error(
      `[MIGRATION_RECOVERY_BLOCKED] No Git repository or worktree detected via "git rev-parse --git-dir" in ${cwd}.\n` +
        `Run this script inside your local Git clone of NEXORA BUSINESS AI, or supply the recovered file via:\n` +
        `  npm run db:recover-0004 -- --from-file=./recovered_0004.sql`
    );
  }

  const relFilePath = `drizzle/${KNOWN_MIGRATION_0004_TAG}.sql`;
  const logOutput = execFileSync(
    'git',
    ['log', '--all', '--reflog', '--full-history', '--follow', '--format=%H', '--', relFilePath],
    {
      cwd,
      encoding: 'utf8',
      maxBuffer: GIT_MAX_BUFFER_BYTES,
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );

  const uniqueCommits = Array.from(
    new Set(
      logOutput
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean)
    )
  );

  if (uniqueCommits.length === 0) {
    throw new Error(
      `[MIGRATION_RECOVERY_FAILED] Git history contains 0 commits for ${relFilePath}. Run "git fetch --all" and retry.`
    );
  }

  const normalizedTarget = targetHash.trim().toLowerCase();
  const candidates: HistoricalGitBlobCandidate[] = [];

  for (const sha of uniqueCommits) {
    let rawBuf: Buffer;
    try {
      rawBuf = execFileSync('git', ['cat-file', '-p', `${sha}:${relFilePath}`], {
        cwd,
        maxBuffer: GIT_MAX_BUFFER_BYTES,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch {
      // Commit where file was deleted or existed under a different path
      continue;
    }

    const rawHash = crypto.createHash('sha256').update(rawBuf).digest('hex');
    if (rawHash === normalizedTarget) {
      candidates.push({ commitSha: sha, variant: 'raw', buffer: rawBuf });
    }

    const rawText = rawBuf.toString('utf8');
    const lfBuf = Buffer.from(rawText.replace(/\r\n/g, '\n'), 'utf8');
    if (!lfBuf.equals(rawBuf)) {
      const lfHash = crypto.createHash('sha256').update(lfBuf).digest('hex');
      if (lfHash === normalizedTarget) {
        candidates.push({ commitSha: sha, variant: 'lf', buffer: lfBuf });
      }
    }

    const crlfBuf = Buffer.from(rawText.replace(/\r\n/g, '\n').replace(/\n/g, '\r\n'), 'utf8');
    if (!crlfBuf.equals(rawBuf) && !crlfBuf.equals(lfBuf)) {
      const crlfHash = crypto.createHash('sha256').update(crlfBuf).digest('hex');
      if (crlfHash === normalizedTarget) {
        candidates.push({ commitSha: sha, variant: 'crlf', buffer: crlfBuf });
      }
    }
  }

  return selectUnambiguousHistoricalCandidate(candidates, normalizedTarget);
}

/**
 * Executes the Phase 5E.2 CLI workflow using either `--from-file` or local Git history scanning.
 */
export function executeMigration0004RecoveryCli(
  argv: string[] = process.argv.slice(2),
  options?: {
    cwd?: string;
    migrationsFolder?: string;
    allowCustomTargetHashForUnitTestOnly?: boolean;
    customTargetHashForUnitTestOnly?: string;
    expectedCurrent0004HashForUnitTestOnly?: string;
  }
): Migration0004RecoveryExecutionResult & {
  matchedCommitShas: string[];
  sourceMode: 'from-file' | 'git-history';
} {
  const cwd = options?.cwd ?? process.cwd();
  const parsedArgs = parseRecoveryCliArgs(argv);

  const targetHash =
    options?.allowCustomTargetHashForUnitTestOnly && options?.customTargetHashForUnitTestOnly
      ? options.customTargetHashForUnitTestOnly
      : KNOWN_MIGRATION_0004_PRODUCTION_RECORDED_HASH;

  let verifiedBuffer: Buffer;
  let matchedCommitShas: string[] = [];
  let sourceMode: 'from-file' | 'git-history';

  if (parsedArgs.fromFilePath !== null) {
    const candidatePath = path.resolve(cwd, parsedArgs.fromFilePath);
    if (!fs.existsSync(candidatePath)) {
      throw new Error(`[MIGRATION_RECOVERY_FAILED] Candidate file not found: ${candidatePath}`);
    }
    verifiedBuffer = fs.readFileSync(candidatePath);
    sourceMode = 'from-file';
  } else {
    const selected = scanGitHistoryForMigration0004(cwd, targetHash);
    verifiedBuffer = selected.buffer;
    matchedCommitShas = selected.commitShas;
    sourceMode = 'git-history';
  }

  const result = applyVerifiedMigration0004Recovery({
    historical0004Sql: verifiedBuffer,
    migrationsFolder: options?.migrationsFolder,
    targetProductionHash: targetHash,
    allowCustomTargetHashForUnitTestOnly: options?.allowCustomTargetHashForUnitTestOnly,
    expectedCurrent0004Hash: options?.expectedCurrent0004HashForUnitTestOnly,
  });

  return {
    ...result,
    matchedCommitShas,
    sourceMode,
  };
}

const isDirectExecution =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  try {
    const output = executeMigration0004RecoveryCli(process.argv.slice(2));
    console.log(
      JSON.stringify(
        {
          status: 'MIGRATION_0004_RECOVERY_OK',
          ...output,
        },
        null,
        2
      )
    );
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
