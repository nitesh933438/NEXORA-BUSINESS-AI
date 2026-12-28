#!/usr/bin/env node
/**
 * NEXORA BUSINESS AI — Deterministic Test Suite Runner
 *
 * Classifies and executes every test file in tests/ with strict safety guards:
 * - unit:        Pure logic, config/security helpers, and React SSR tests (no DB)
 * - integration: PGlite in-memory tests locally, or isolated PostgreSQL tests when
 *                DATABASE_URL is configured in CI (never allowed against Neon/prod)
 * - all:         Complete deterministic suite (unit + integration)
 *
 * Fails loudly if any tests/*.test.ts file exists on disk without being registered.
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const TESTS_DIR = path.join(ROOT_DIR, 'tests');

export const UNIT_TESTS = [
  'tests/appShell.test.ts',
  'tests/attendancePhase3b12.test.ts',
  'tests/authRoutingPhase2d4.test.ts',
  'tests/automationPhase3b16.test.ts',
  'tests/financialsPhase3b10.test.ts',
  'tests/firebaseAuthRepair.test.ts',
  'tests/geminiR2Phase4b4.test.ts',
  'tests/hrPhase3b11.test.ts',
  'tests/inventoryPhase3b8.test.ts',
  'tests/marketingPhase3b14.test.ts',
  'tests/notificationsPhase3b18.test.ts',
  'tests/phase5b-functional-hardening.test.ts',
  'tests/productionDbRazorpaySecurityPhase4b5.test.ts',
  'tests/profileSettingsPhase3b19.test.ts',
  'tests/projectsPhase3b13.test.ts',
  'tests/pwaResponsiveUi.test.ts',
  'tests/quotationsInvoicesPhase3b9.test.ts',
  'tests/salesOrdersModule.test.ts',
  'tests/subscriptionBillingPhase3b17.test.ts',
  'tests/superAdminPhase3b20.test.ts',
  'tests/theme.test.ts',
  'tests/uiComponents.test.ts',
  'tests/whatsappPhase3b15.test.ts',
];

export const INTEGRATION_TESTS = [
  'tests/advancedBiPhase4b.test.ts',
  'tests/apiRecovery.test.ts',
  'tests/attendanceEventsPhase4e3b6.test.ts',
  'tests/auditLogsPhase4d3.test.ts',
  'tests/biAnalyticsPhase4a.test.ts',
  'tests/bundlePrivacyPhase4b3.test.ts',
  'tests/crmModule.test.ts',
  'tests/crmSalesEventsPhase4e3b1.test.ts',
  'tests/crossTenantFkSecurityPhase4b8.test.ts',
  'tests/crossTenantFkWebhookRateLimitPhase4b6.test.ts',
  'tests/dashboardAnalytics.test.ts',
  'tests/delayIdempotencyPhase4e3b13d.test.ts',
  'tests/delayNormalizationPhase4e3b13c.test.ts',
  'tests/e2e-complete-audit.test.ts',
  'tests/emailTemplatesPhase4d3.test.ts',
  'tests/endpointWiringPhase4d5.test.ts',
  'tests/errorHandlingPhase4d4.test.ts',
  'tests/financeEventsPhase4e3b2.test.ts',
  'tests/hrEmployeeEventsPhase4e3b5.test.ts',
  'tests/hrLeaveEventsPhase4e3b17.test.ts',
  'tests/inventoryEventsPhase4e3b3.test.ts',
  'tests/inventoryModule.test.ts',
  'tests/invitationSecurityPhase4b2.test.ts',
  'tests/leaveAttendancePhase4c3.test.ts',
  'tests/marketingCampaignEventsPhase4e3b7.test.ts',
  'tests/notificationsPhase4d2.test.ts',
  'tests/phase5a-commercial-launch.test.ts',
  'tests/phase5a1-production-hardening.test.ts',
  'tests/phase5b4-remediation.test.ts',
  'tests/phase5c-beta-validation.test.ts',
  'tests/phase5d-live-verification-gate.test.ts',
  'tests/phase6BillingQuotaWebhookRemediation.test.ts',
  'tests/phase7-automation.test.ts',
  'tests/phase8-billing.test.ts',
  'tests/phase9-superadmin.test.ts',
  'tests/pinnedDelayResumePhase4e3b13b.test.ts',
  'tests/productionMigrationVerification.test.ts',
  'tests/projectsTasksEventsPhase4e3b4.test.ts',
  'tests/quotationInvoiceRbacKanbanPhase4c5.test.ts',
  'tests/quotationsInvoicesPhase4c5.test.ts',
  'tests/relativeDelayCleanupPhase4e3b13a.test.ts',
  'tests/reportingDeploymentPhase4d42.test.ts',
  'tests/reportingPhase4d4.test.ts',
  'tests/scheduleEvaluatorPhase4e3a.test.ts',
  'tests/security.test.ts',
  'tests/shiftUniquenessPhase4c31.test.ts',
  'tests/stockTransfersPhase3b.test.ts',
  'tests/storage.test.ts',
  'tests/teamModulePhase4d1.test.ts',
  'tests/whatsappInboundEventsPhase4e3b8.test.ts',
  'tests/whatsappTenantIsolationPhase4c1.test.ts',
  'tests/workerCorePhase4e2.test.ts',
];

function verifyTestRegistryCompleteness() {
  const onDisk = fs
    .readdirSync(TESTS_DIR)
    .filter((f) => f.endsWith('.test.ts'))
    .sort()
    .map((f) => `tests/${f}`);

  const registered = [...UNIT_TESTS, ...INTEGRATION_TESTS];
  const registeredSet = new Set(registered);

  if (registeredSet.size !== registered.length) {
    console.error('[TEST_RUNNER_ERROR] Duplicate test file registered in scripts/run-tests.mjs.');
    process.exit(1);
  }

  const unregistered = onDisk.filter((f) => !registeredSet.has(f));
  const missingOnDisk = registered.filter((f) => !onDisk.includes(f));

  if (unregistered.length > 0 || missingOnDisk.length > 0) {
    if (unregistered.length > 0) {
      console.error('[TEST_RUNNER_ERROR] Unregistered test files found in tests/:', unregistered);
    }
    if (missingOnDisk.length > 0) {
      console.error('[TEST_RUNNER_ERROR] Registered test files missing on disk:', missingOnDisk);
    }
    process.exit(1);
  }

  return onDisk.length;
}

function assertSafeTestDatabaseUrl(dbUrl) {
  if (!dbUrl || !dbUrl.trim()) {
    return;
  }
  let parsed;
  try {
    parsed = new URL(dbUrl);
  } catch {
    console.error('[TEST_RUNNER_ERROR] DATABASE_URL is not a valid URL.');
    process.exit(1);
  }
  const host = parsed.hostname.toLowerCase();
  const isLocalHost = host === 'localhost' || host === '127.0.0.1' || host === 'postgres';
  if (!isLocalHost || host.endsWith('.neon.tech') || host.includes('render.com')) {
    console.error(
      `[TEST_RUNNER_SAFETY_ABORT] Refusing to run integration tests against non-local DATABASE_URL host "${host}".`
    );
    process.exit(1);
  }
}

function runCli() {
  const mode = (process.argv[2] || 'all').trim().toLowerCase();
  const totalRegistered = verifyTestRegistryCompleteness();

  let selectedFiles;
  if (mode === 'unit') {
    selectedFiles = UNIT_TESTS;
  } else if (mode === 'integration') {
    selectedFiles = INTEGRATION_TESTS;
  } else if (mode === 'all') {
    selectedFiles = [...UNIT_TESTS, ...INTEGRATION_TESTS];
  } else if (mode === 'list') {
    console.log(
      JSON.stringify(
        {
          totalDiscovered: totalRegistered,
          unitCount: UNIT_TESTS.length,
          integrationCount: INTEGRATION_TESTS.length,
          unit: UNIT_TESTS,
          integration: INTEGRATION_TESTS,
        },
        null,
        2
      )
    );
    process.exit(0);
  } else {
    console.error(`[TEST_RUNNER_ERROR] Unknown test mode "${mode}". Use: unit | integration | all | list`);
    process.exit(1);
  }

  if (mode !== 'unit') {
    assertSafeTestDatabaseUrl(process.env.DATABASE_URL);
  }

  const tsxCli = path.join(ROOT_DIR, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  if (!fs.existsSync(tsxCli)) {
    console.error(`[TEST_RUNNER_ERROR] Missing TSX CLI entrypoint at ${tsxCli}. Run "npm ci" first.`);
    process.exit(1);
  }

  const testEnv = {
    ...process.env,
    NODE_ENV: 'test',
  };

  if (mode === 'unit') {
    delete testEnv.DATABASE_URL;
  }

  console.log(
    `[NEXORA TEST RUNNER] mode=${mode} files=${selectedFiles.length}/${totalRegistered} db=${
      mode === 'unit'
        ? 'none (unit)'
        : testEnv.DATABASE_URL
          ? 'isolated-postgres'
          : 'pglite-in-memory'
    }`
  );

  const result = spawnSync(
    process.execPath,
    [tsxCli, '--test', '--test-concurrency=1', ...selectedFiles],
    {
      cwd: ROOT_DIR,
      env: testEnv,
      stdio: 'inherit',
    }
  );

  if (result.error) {
    console.error('[TEST_RUNNER_ERROR] Failed to execute tsx:', result.error.message);
    process.exit(1);
  }

  process.exit(result.status ?? 1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  runCli();
}
