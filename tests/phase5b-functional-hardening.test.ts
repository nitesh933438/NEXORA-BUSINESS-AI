import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { NEXORA_MODULES } from '../src/config/modules.ts';
import {
  isModuleVisibleInNav,
  resolveShellLayoutForWidth,
  TARGET_BREAKPOINT_WIDTHS,
} from '../src/lib/appShell.ts';
import { executeApiBlobRequest } from '../src/lib/apiClient.ts';
import {
  resolveRouteFromLocation,
  buildModulePath,
} from '../src/lib/router.ts';
import { requireAuth, setTokenVerifierForTesting } from '../src/middleware/auth.ts';
import { isGuestSandboxShortcutAllowed, GOOGLE_ONLY_ADMIN_EMAILS } from '../src/lib/authHelpers.ts';

function walkTsFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkTsFiles(fullPath, acc);
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      acc.push(fullPath);
    }
  }
  return acc;
}

describe('Phase 5B: Complete SaaS Functional Hardening & End-to-End Verification Suite', () => {
  describe('1. Complete 20-Module Registry, Route Resolution & AppShell Wiring', () => {
    it('verifies all 20 business modules are registered, routable under /app/:id, and wired in AppShell', () => {
      assert.equal(NEXORA_MODULES.length, 20);

      const expectedModuleIds = [
        'overview',
        'ai-assistant',
        'crm',
        'leads',
        'sales-orders',
        'products-inventory',
        'quotations-invoices',
        'income-expenses',
        'employees-hr',
        'attendance',
        'projects-tasks',
        'marketing-campaigns',
        'whatsapp',
        'automation',
        'analytics-reports',
        'team',
        'subscription-billing',
        'notifications',
        'profile-settings',
        'super-admin',
      ];

      const actualIds = NEXORA_MODULES.map((m) => m.id);
      assert.deepEqual(actualIds, expectedModuleIds);

      const appShellSrc = fs.readFileSync(
        path.resolve(process.cwd(), 'src/components/AppShell.tsx'),
        'utf8'
      );

      for (const mod of NEXORA_MODULES) {
        const modPath = buildModulePath(mod.id);
        const resolved = resolveRouteFromLocation(modPath, '');
        assert.equal(resolved.kind, 'workspace');
        assert.equal(resolved.activeModule, mod.id);

        if (mod.id !== 'overview') {
          assert.ok(
            appShellSrc.includes(`activeModule === '${mod.id}'`),
            `AppShell must explicitly wire dedicated view for module '${mod.id}'`
          );
        }
      }
    });

    it('enforces strict RBAC visibility across Owner, Admin, Manager, Employee, and Super Admin roles', () => {
      const superAdminMod = NEXORA_MODULES.find((m) => m.id === 'super-admin')!;
      const billingMod = NEXORA_MODULES.find((m) => m.id === 'subscription-billing')!;
      const crmMod = NEXORA_MODULES.find((m) => m.id === 'crm')!;

      // Super Admin module is hidden for standard Owners unless isSuperAdmin is true
      assert.equal(isModuleVisibleInNav(superAdminMod, 'owner', false), false);
      assert.equal(isModuleVisibleInNav(superAdminMod, 'owner', true), true);

      // Billing module is accessible to Owner/Admin, restricted for Employee
      assert.equal(isModuleVisibleInNav(billingMod, 'owner', false), true);
      assert.equal(isModuleVisibleInNav(billingMod, 'employee', false), false);

      // CRM module is accessible to operational roles
      assert.equal(isModuleVisibleInNav(crmMod, 'employee', false), true);
    });
  });

  describe('2. Frontend-to-Backend Authenticated API Integration & Zero Unauthenticated Fetch Leaks', () => {
    it('ensures zero frontend component files use raw unauthenticated fetch() instead of centralized apiClient', () => {
      const componentFiles = walkTsFiles(path.resolve(process.cwd(), 'src/components'));
      const rawFetchOffenders: string[] = [];

      for (const file of componentFiles) {
        const content = fs.readFileSync(file, 'utf8');
        const lines = content.split('\n');
        lines.forEach((line, idx) => {
          if (/\bfetch\s*\(/.test(line)) {
            rawFetchOffenders.push(`${path.relative(process.cwd(), file)}:${idx + 1}`);
          }
        });
      }

      assert.deepEqual(
        rawFetchOffenders,
        [],
        `Found unauthenticated raw fetch() calls in UI components: ${rawFetchOffenders.join(', ')}`
      );
    });

    it('verifies AuditLogsDashboardView uses authenticated apiRequest and executeApiBlobRequest with Bearer token', async () => {
      const auditViewSrc = fs.readFileSync(
        path.resolve(process.cwd(), 'src/components/modules/audit/AuditLogsDashboardView.tsx'),
        'utf8'
      );

      assert.equal(auditViewSrc.includes('fetch('), false);
      assert.equal(auditViewSrc.includes('apiRequest<'), true);
      assert.equal(auditViewSrc.includes('executeApiBlobRequest('), true);

      // Verify executeApiBlobRequest attaches Bearer token and refreshes on 401
      let callCount = 0;
      const blobResult = await executeApiBlobRequest('/api/organizations/42/audit-logs/export', {
        method: 'GET',
        activeOrgId: 42,
        getAuthToken: async (forceRefresh) =>
          forceRefresh ? 'fresh-audit-export-token' : 'expired-audit-export-token',
        fetchImpl: (async (_url: any, init: any) => {
          callCount += 1;
          const authHeader = (init?.headers as Record<string, string>)?.Authorization;
          if (callCount === 1) {
            assert.equal(authHeader, 'Bearer expired-audit-export-token');
            return new Response(JSON.stringify({ error: 'Unauthorized' }), {
              status: 401,
              headers: { 'content-type': 'application/json' },
            });
          }
          assert.equal(authHeader, 'Bearer fresh-audit-export-token');
          return new Response('id,action,actor\n1,CREATE,owner@acme.io', {
            status: 200,
            headers: {
              'content-type': 'text/csv',
              'content-disposition': 'attachment; filename="audit-logs-org-42.csv"',
            },
          });
        }) as typeof fetch,
      });

      assert.equal(callCount, 2);
      assert.equal(blobResult.filename, 'audit-logs-org-42.csv');
      assert.equal(blobResult.contentType, 'text/csv');
    });

    it('verifies every frontend apiRequest / executeApiRequest path matches a registered server.ts route', () => {
      const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
      const routeRegex =
        /app\.(get|post|put|patch|delete)\(\s*(['"`])([^'"`]+)\2/g;
      const serverRoutes: string[] = [];
      let m: RegExpExecArray | null;
      while ((m = routeRegex.exec(serverSrc))) {
        serverRoutes.push(m[3]);
      }
      assert.ok(serverRoutes.length >= 170);

      const routeMatchers = serverRoutes.map((routePath) => {
        const fullPattern =
          '^' +
          routePath
            .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
            .replace(/:([a-zA-Z0-9_]+)/g, '[^/]+') +
          '$';
        const orgStripped = routePath.startsWith('/api/organizations/:orgId')
          ? '^' +
            routePath
              .replace(/^\/api\/organizations\/:orgId/, '')
              .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
              .replace(/:([a-zA-Z0-9_]+)/g, '[^/]+') +
            '$'
          : null;
        return {
          fullRe: new RegExp(fullPattern),
          orgRelRe: orgStripped ? new RegExp(orgStripped) : null,
        };
      });

      const feFiles = walkTsFiles(path.resolve(process.cwd(), 'src'));
      const unmatchedCalls: string[] = [];

      for (const file of feFiles) {
        const src = fs.readFileSync(file, 'utf8');
        const callRe =
          /(?:apiRequest|executeApiRequest|executeApiBlobRequest)\s*(?:<[^>]*>)?\(\s*(['"`])([^'"`]+)\1/g;
        let cm: RegExpExecArray | null;
        while ((cm = callRe.exec(src))) {
          let norm = cm[2].replace(/\$\{[^}]+\}/g, '123').split('?')[0];
          if (!norm.startsWith('/')) norm = '/' + norm;
          const isMatched = routeMatchers.some(
            (rm) =>
              rm.fullRe.test(norm) ||
              (!norm.startsWith('/api/') && rm.orgRelRe && rm.orgRelRe.test(norm)) ||
              rm.fullRe.test('/api' + norm)
          );
          if (!isMatched) {
            unmatchedCalls.push(`${path.relative(process.cwd(), file)} -> ${cm[2]}`);
          }
        }
      }

      assert.deepEqual(unmatchedCalls, []);
    });
  });

  describe('3. Security, Multi-Tenancy & Super Admin Isolation', () => {
    it('verifies zero native blocking browser dialogs (window.alert/confirm/prompt) or dangerous innerHTML exist in UI components', () => {
      const componentFiles = walkTsFiles(path.resolve(process.cwd(), 'src/components'));
      const violations: string[] = [];

      for (const file of componentFiles) {
        const src = fs.readFileSync(file, 'utf8');
        const lines = src.split('\n');
        lines.forEach((line, idx) => {
          if (
            /window\.alert\s*\(|window\.confirm\s*\(|window\.prompt\s*\(|dangerouslySetInnerHTML/.test(
              line
            )
          ) {
            violations.push(`${path.relative(process.cwd(), file)}:${idx + 1}`);
          }
        });
      }

      assert.deepEqual(violations, []);
    });

    it('enforces production sandbox prohibition and Super Admin Google-only authentication on client and server', async () => {
      assert.equal(isGuestSandboxShortcutAllowed({ prod: true }), false);
      assert.deepEqual(GOOGLE_ONLY_ADMIN_EMAILS, [
        'nitesh933438@gmail.com',
        'niteshkumarbaliyakothi@gmail.com',
      ]);

      setTokenVerifierForTesting(async () => ({
        uid: 'sa_uid_2',
        email: 'niteshkumarbaliyakothi@gmail.com',
        email_verified: true,
        firebase: { sign_in_provider: 'password' },
      } as any));

      try {
        let statusSet = 200;
        let jsonPayload: any = null;
        let nextCalled = false;
        await requireAuth(
          {
            headers: { authorization: 'Bearer test-non-google-sa-token' },
            socket: { remoteAddress: '127.0.0.1' },
            originalUrl: '/api/super-admin/overview',
          } as any,
          {
            status(code: number) {
              statusSet = code;
              return this;
            },
            json(body: any) {
              jsonPayload = body;
              return this;
            },
          } as any,
          () => {
            nextCalled = true;
          }
        );

        assert.equal(nextCalled, false);
        assert.equal(statusSet, 403);
        assert.equal(jsonPayload?.code, 'SUPER_ADMIN_GOOGLE_AUTH_REQUIRED');
      } finally {
        setTokenVerifierForTesting(null);
      }
    });
  });

  describe('4. Responsive UI Verification Across All 11 Target Viewports (320px–1920px)', () => {
    it('verifies layout specifications across all 11 required widths (320px–1920px)', () => {
      const requiredWidths = [320, 360, 375, 390, 430, 768, 820, 1024, 1280, 1440, 1920];
      assert.deepEqual([...TARGET_BREAKPOINT_WIDTHS], requiredWidths);

      for (const width of requiredWidths) {
        const spec = resolveShellLayoutForWidth(width);
        assert.equal(spec.width, width);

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
    });

    it('verifies every <table> in src/components is wrapped in a horizontally scrollable container', () => {
      const componentFiles = walkTsFiles(path.resolve(process.cwd(), 'src/components'));
      const unwrappedTables: string[] = [];

      for (const file of componentFiles) {
        const src = fs.readFileSync(file, 'utf8');
        const lines = src.split('\n');
        lines.forEach((line, idx) => {
          if (line.includes('<table')) {
            const windowLines = lines.slice(Math.max(0, idx - 12), idx + 1).join(' ');
            if (
              !windowLines.includes('overflow-x-auto') &&
              !windowLines.includes('TableContainer') &&
              !windowLines.includes('nx-table-scroll') &&
              !windowLines.includes('ResponsiveTable')
            ) {
              unwrappedTables.push(`${path.relative(process.cwd(), file)}:${idx + 1}`);
            }
          }
        });
      }

      assert.deepEqual(unwrappedTables, []);
    });
  });
});
