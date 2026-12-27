import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  TARGET_BREAKPOINT_WIDTHS,
  SIDEBAR_MODULE_LABELS,
  classifyViewportWidth,
  resolveShellLayoutForWidth,
  isModuleVisibleInNav,
  getVisibleModulesForRole,
  getVisibleCategoriesForRole,
  getSidebarModuleLabel,
  filterCategoriesByQuery,
  isValidModuleDestination,
  handleDialogKeyDown,
  lockBodyScroll,
} from '../src/lib/appShell.ts';
import {
  buildModulePath,
  buildUrlWithParams,
  computeAuthNavigationDecision,
  extractModuleFromCanonicalPath,
  isValidModuleId,
  normalizePathname,
  resolveRouteFromLocation,
  sanitizeRedirectDestination,
  syncBrowserHistoryUrl,
} from '../src/lib/router.ts';
import { NEXORA_MODULES } from '../src/config/modules.ts';

describe('Phase UI-2 — Responsive Application Shell & Navigation Security', () => {
  it('1. classifies all 11 target viewport widths (320px–1920px) into mobile, tablet, and desktop tiers', () => {
    assert.deepEqual(
      TARGET_BREAKPOINT_WIDTHS,
      [320, 360, 375, 390, 430, 768, 820, 1024, 1280, 1440, 1920]
    );

    for (const width of [320, 360, 375, 390, 430]) {
      assert.equal(classifyViewportWidth(width), 'mobile', `Expected ${width}px to be mobile`);
      const layout = resolveShellLayoutForWidth(width);
      assert.equal(layout.persistentSidebarVisible, false);
      assert.equal(layout.mobileDrawerAvailable, true);
    }

    for (const width of [768, 820, 1024]) {
      assert.equal(classifyViewportWidth(width), 'tablet', `Expected ${width}px to be tablet`);
      const layout = resolveShellLayoutForWidth(width);
      assert.equal(layout.persistentSidebarVisible, true);
      assert.equal(layout.mobileDrawerAvailable, false);
    }

    for (const width of [1280, 1440, 1920]) {
      assert.equal(classifyViewportWidth(width), 'desktop', `Expected ${width}px to be desktop`);
      const layout = resolveShellLayoutForWidth(width);
      assert.equal(layout.persistentSidebarVisible, true);
      assert.equal(layout.defaultSidebarCollapsed, false);
      assert.equal(layout.mobileDrawerAvailable, false);
    }
  });

  it('2. defaults narrow tablet (768px, 820px) sidebar to compact rail while respecting explicit user expand/collapse preference', () => {
    const narrowTabletDefault = resolveShellLayoutForWidth(768, null);
    assert.equal(narrowTabletDefault.defaultSidebarCollapsed, true);

    const narrowTabletExpandedByUser = resolveShellLayoutForWidth(768, false);
    assert.equal(narrowTabletExpandedByUser.defaultSidebarCollapsed, false);

    const wideTabletDefault = resolveShellLayoutForWidth(1024, null);
    assert.equal(wideTabletDefault.defaultSidebarCollapsed, false);

    const desktopCollapsedByUser = resolveShellLayoutForWidth(1440, true);
    assert.equal(desktopCollapsedByUser.defaultSidebarCollapsed, true);
  });

  it('3. hides Super Admin navigation from ordinary users across all organization roles and exposes it only when isSuperAdmin is true', () => {
    const roles = ['owner', 'admin', 'manager', 'employee'] as const;
    for (const role of roles) {
      const visibleForOrdinary = getVisibleModulesForRole(role, false);
      assert.equal(
        visibleForOrdinary.some((m) => m.id === 'super-admin'),
        false,
        `Super Admin module must not be visible to ordinary ${role}`
      );
    }

    const visibleForSuperAdmin = getVisibleModulesForRole('owner', true);
    assert.equal(
      visibleForSuperAdmin.some((m) => m.id === 'super-admin'),
      true,
      'Super Admin module must be visible when isSuperAdmin is true'
    );
  });

  it('4. preserves role-based navigation visibility across owner, admin, manager, and employee roles', () => {
    const ownerModules = getVisibleModulesForRole('owner', false);
    const adminModules = getVisibleModulesForRole('admin', false);
    const managerModules = getVisibleModulesForRole('manager', false);
    const employeeModules = getVisibleModulesForRole('employee', false);

    // Total modules = 20; ordinary owner/admin see 19 (all except super-admin)
    assert.equal(ownerModules.length, 19);
    assert.equal(adminModules.length, 19);

    // Manager cannot see subscription-billing (owner/admin only) or super-admin -> 18 modules
    assert.equal(managerModules.length, 18);
    assert.equal(
      managerModules.some((m) => m.id === 'subscription-billing'),
      false
    );

    // Employee sees only employee-permitted operational modules (10 modules)
    assert.equal(employeeModules.length, 10);
    const restrictedForEmployee = [
      'quotations-invoices',
      'income-expenses',
      'employees-hr',
      'marketing-campaigns',
      'whatsapp',
      'automation',
      'analytics-reports',
      'team',
      'subscription-billing',
      'super-admin',
    ] as const;

    for (const restrictedId of restrictedForEmployee) {
      assert.equal(
        employeeModules.some((m) => m.id === restrictedId),
        false,
        `Employee navigation must not expose restricted module ${restrictedId}`
      );
    }

    // Categories with zero permitted modules are omitted cleanly
    const employeeCategories = getVisibleCategoriesForRole('employee', false);
    assert.ok(employeeCategories.every((group) => group.modules.length > 0));
  });

  it('5. validates that every navigation item points to a valid registered module destination', () => {
    for (const mod of NEXORA_MODULES) {
      assert.equal(isValidModuleDestination(mod.id), true);
      assert.ok(mod.shortTitle.length > 0);
      assert.ok(mod.title.length > 0);
    }
    assert.equal(isValidModuleDestination('non-existent-module'), false);
  });

  it('6. handles Escape key dismissal and Tab / Shift+Tab focus trapping inside mobile drawer and modals', () => {
    let closedCount = 0;
    let firstFocused = 0;
    let lastFocused = 0;

    const firstEl = { focus: () => { firstFocused += 1; } };
    const middleEl = { focus: () => {} };
    const lastEl = { focus: () => { lastFocused += 1; } };
    const focusables = [firstEl, middleEl, lastEl];

    // Escape closes open drawer
    let defaultPrevented = false;
    const escResult = handleDialogKeyDown(
      { key: 'Escape', preventDefault: () => { defaultPrevented = true; } },
      { isOpen: true, onClose: () => { closedCount += 1; }, focusableElements: focusables }
    );
    assert.equal(escResult, 'closed');
    assert.equal(closedCount, 1);
    assert.equal(defaultPrevented, true);

    // Tab on last element wraps to first element
    let tabPrevented = false;
    const tabForwardResult = handleDialogKeyDown(
      { key: 'Tab', shiftKey: false, preventDefault: () => { tabPrevented = true; } },
      {
        isOpen: true,
        onClose: () => {},
        focusableElements: focusables,
        activeElement: lastEl,
      }
    );
    assert.equal(tabForwardResult, 'trapped-first');
    assert.equal(firstFocused, 1);
    assert.equal(tabPrevented, true);

    // Shift+Tab on first element wraps to last element
    let shiftTabPrevented = false;
    const tabBackwardResult = handleDialogKeyDown(
      { key: 'Tab', shiftKey: true, preventDefault: () => { shiftTabPrevented = true; } },
      {
        isOpen: true,
        onClose: () => {},
        focusableElements: focusables,
        activeElement: firstEl,
      }
    );
    assert.equal(tabBackwardResult, 'trapped-last');
    assert.equal(lastFocused, 1);
    assert.equal(shiftTabPrevented, true);

    // Closed dialog ignores keyboard events
    const closedIgnoreResult = handleDialogKeyDown(
      { key: 'Escape', preventDefault: () => {} },
      { isOpen: false, onClose: () => { closedCount += 1; }, focusableElements: focusables }
    );
    assert.equal(closedIgnoreResult, 'ignored');
    assert.equal(closedCount, 1);
  });

  it('7. locks background body scroll when mobile drawer opens and restores original overflow on close', () => {
    const mockBodyStyle = { overflow: 'auto' };
    const unlock = lockBodyScroll(mockBodyStyle);
    assert.equal(mockBodyStyle.overflow, 'hidden');

    unlock();
    assert.equal(mockBodyStyle.overflow, 'auto');
  });

  it('8. verifies AppShell, CommandPalette, and index.css implement required ARIA attributes, focus restoration, role filtering, and unlayered focus-visible styles', () => {
    const appShellSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/AppShell.tsx'),
      'utf8'
    );
    const commandPaletteSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/CommandPalette.tsx'),
      'utf8'
    );
    const indexCssSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/index.css'),
      'utf8'
    );

    // Persistent sidebar & mobile drawer breakpoint alignment (md:flex / md:hidden)
    assert.ok(appShellSource.includes('id="nexora-desktop-sidebar"'));
    assert.ok(appShellSource.includes('id="nexora-mobile-drawer"'));
    assert.ok(appShellSource.includes('aria-expanded={mobileMenuOpen}'));
    assert.ok(appShellSource.includes('aria-controls="nexora-mobile-drawer"'));
    assert.ok(appShellSource.includes('aria-current={isActive ? \'page\' : undefined}'));

    // Focus moves into drawer on open and restores to trigger on close
    assert.ok(appShellSource.includes('drawerCloseButtonRef.current?.focus()'));
    assert.ok(appShellSource.includes('mobileMenuTriggerRef.current?.focus()'));

    // Selecting a module closes the mobile drawer
    assert.ok(appShellSource.includes('setActiveModule(id);'));
    assert.ok(appShellSource.includes('setMobileMenuOpen(false);'));

    // Role-filtered navigation in both AppShell and CommandPalette
    assert.ok(appShellSource.includes('getVisibleCategoriesForRole('));
    assert.ok(commandPaletteSource.includes('getVisibleModulesForRole('));

    // Three-state theme selector present in both header and mobile drawer
    assert.ok(appShellSource.includes('Workspace header theme preference selector'));
    assert.ok(appShellSource.includes('Mobile theme preference selector'));

    // Unlayered :focus-visible in src/index.css
    assert.ok(indexCssSource.includes('outline: 2px solid var(--focus-ring) !important;'));
  });

  it('9. maps all 20 NEXORA modules to canonical sidebar labels and supports real-time sidebar category filtering', () => {
    const expectedLabels = [
      'Overview',
      'AI Assistant',
      'CRM',
      'Leads',
      'Sales & Orders',
      'Products & Inventory',
      'Quotations & Invoices',
      'Income & Expenses',
      'Employees & HR',
      'Attendance & Leave',
      'Projects & Tasks',
      'Marketing',
      'WhatsApp',
      'AI Automation',
      'Analytics & Reports',
      'Team',
      'Subscription & Billing',
      'Notifications',
      'Profile & Settings',
      'Super Admin',
    ];

    assert.equal(NEXORA_MODULES.length, 20);
    const mappedLabels = NEXORA_MODULES.map((m) => getSidebarModuleLabel(m));
    assert.deepEqual(mappedLabels, expectedLabels);
    assert.equal(Object.keys(SIDEBAR_MODULE_LABELS).length, 20);

    const allCategories = getVisibleCategoriesForRole('owner', true);
    const whatsappFilter = filterCategoriesByQuery(allCategories, 'whatsapp');
    assert.equal(whatsappFilter.length, 1);
    assert.equal(whatsappFilter[0].modules.length, 1);
    assert.equal(whatsappFilter[0].modules[0].id, 'whatsapp');

    const emptyQueryFilter = filterCategoriesByQuery(allCategories, '   ');
    assert.equal(emptyQueryFilter.length, allCategories.length);
  });

  it('10. resolves /, /login, /app, /dashboard, all 20 valid /app/:moduleId routes, and classifies invalid paths as not_found', () => {
    // 1) Root landing route
    const rootRoute = resolveRouteFromLocation('/', '');
    assert.equal(rootRoute.kind, 'landing');
    assert.equal(rootRoute.viewMode, 'landing');
    assert.equal(rootRoute.activeModule, 'overview');
    assert.equal(rootRoute.canonicalPath, '/');

    // 2) Login route
    const loginRoute = resolveRouteFromLocation('/login', '?redirect=%2Fapp%2Fsales-orders');
    assert.equal(loginRoute.kind, 'login');
    assert.equal(loginRoute.viewMode, 'app');
    assert.equal(loginRoute.activeModule, 'sales-orders');
    assert.equal(loginRoute.redirectTo, '/app/sales-orders');

    // 3) Workspace overview routes (/app, /dashboard, /app/overview)
    for (const overviewPath of ['/app', '/app/', '/dashboard', '/app/overview']) {
      const ov = resolveRouteFromLocation(overviewPath, '');
      assert.equal(ov.kind, 'workspace');
      assert.equal(ov.viewMode, 'app');
      assert.equal(ov.activeModule, 'overview');
      assert.equal(ov.canonicalPath, '/app');
    }

    // 4) All 20 registered NEXORA modules
    for (const mod of NEXORA_MODULES) {
      assert.equal(isValidModuleId(mod.id), true);
      const expectedPath = mod.id === 'overview' ? '/app' : `/app/${mod.id}`;
      assert.equal(buildModulePath(mod.id), expectedPath);

      const resolvedMod = resolveRouteFromLocation(`/app/${mod.id}`, '');
      assert.equal(resolvedMod.kind, 'workspace');
      assert.equal(resolvedMod.viewMode, 'app');
      assert.equal(resolvedMod.activeModule, mod.id);
      assert.equal(resolvedMod.canonicalPath, expectedPath);
    }

    // 5) Invalid module IDs and unknown routes -> not_found
    for (const invalidPath of ['/unknown-page', '/app/nonexistent-module', '/app/crm/extra-segment', '/settings']) {
      const nf = resolveRouteFromLocation(invalidPath, '');
      assert.equal(nf.kind, 'not_found', `Expected ${invalidPath} to resolve to not_found`);
    }

    // 6) Sanitizes redirect destinations against external/open redirects
    assert.equal(sanitizeRedirectDestination('https://evil.example.com/app'), null);
    assert.equal(sanitizeRedirectDestination('//evil.example.com'), null);
    assert.equal(sanitizeRedirectDestination('/app/invalid-module'), null);
    assert.equal(sanitizeRedirectDestination('/app/sales-orders'), '/app/sales-orders');
    assert.equal(extractModuleFromCanonicalPath('/app/quotations-invoices'), 'quotations-invoices');
  });

  it('11. preserves authenticated refresh on /app/:moduleId, redirects unauthenticated users to /login with destination, and restores destination after login', () => {
    const salesOrdersRoute = resolveRouteFromLocation('/app/sales-orders', '');

    // While Firebase Auth is still initializing on refresh, hold the route on /app/sales-orders without premature redirect
    const whileInit = computeAuthNavigationDecision({
      route: salesOrdersRoute,
      authInitializing: true,
      isAuthenticated: false,
    });
    assert.equal(whileInit.shouldReplaceUrl, false);
    assert.equal(whileInit.nextRouteKind, 'workspace');
    assert.equal(whileInit.nextViewMode, 'app');
    assert.equal(whileInit.nextActiveModule, 'sales-orders');

    // When Firebase Auth finishes and confirms the user is authenticated -> stay on /app/sales-orders
    const authRefresh = computeAuthNavigationDecision({
      route: salesOrdersRoute,
      authInitializing: false,
      isAuthenticated: true,
    });
    assert.equal(authRefresh.shouldReplaceUrl, false);
    assert.equal(authRefresh.targetUrl, '/app/sales-orders');
    assert.equal(authRefresh.nextRouteKind, 'workspace');
    assert.equal(authRefresh.nextViewMode, 'app');
    assert.equal(authRefresh.nextActiveModule, 'sales-orders');

    // When unauthenticated user opens /app/sales-orders -> replaceState redirect to /login?redirect=%2Fapp%2Fsales-orders
    const unauthProtected = computeAuthNavigationDecision({
      route: salesOrdersRoute,
      authInitializing: false,
      isAuthenticated: false,
    });
    assert.equal(unauthProtected.shouldReplaceUrl, true);
    assert.equal(unauthProtected.targetUrl, '/login?redirect=%2Fapp%2Fsales-orders');
    assert.equal(unauthProtected.nextRouteKind, 'login');
    assert.equal(unauthProtected.nextViewMode, 'app');
    assert.equal(unauthProtected.nextActiveModule, 'sales-orders');

    // After user completes Google Sign-In on /login?redirect=%2Fapp%2Fsales-orders -> returns to /app/sales-orders
    const loginWithRedirect = resolveRouteFromLocation('/login', '?redirect=%2Fapp%2Fsales-orders');
    const postLogin = computeAuthNavigationDecision({
      route: loginWithRedirect,
      authInitializing: false,
      isAuthenticated: true,
    });
    assert.equal(postLogin.shouldReplaceUrl, true);
    assert.equal(postLogin.targetUrl, '/app/sales-orders');
    assert.equal(postLogin.nextRouteKind, 'workspace');
    assert.equal(postLogin.nextViewMode, 'app');
    assert.equal(postLogin.nextActiveModule, 'sales-orders');
  });

  it('12. preserves ?invite=<token> query parameter across /, /login, and /app flows until invitation acceptance', () => {
    const rootInviteRoute = resolveRouteFromLocation('/', '?invite=inv_tok_999');
    assert.equal(rootInviteRoute.kind, 'workspace');
    assert.equal(rootInviteRoute.viewMode, 'app');
    assert.equal(rootInviteRoute.inviteToken, 'inv_tok_999');

    // Unauthenticated user clicking /?invite=inv_tok_999 is routed to /login?invite=inv_tok_999
    const unauthInviteDecision = computeAuthNavigationDecision({
      route: rootInviteRoute,
      authInitializing: false,
      isAuthenticated: false,
    });
    assert.equal(unauthInviteDecision.shouldReplaceUrl, true);
    assert.equal(unauthInviteDecision.targetUrl, '/login?invite=inv_tok_999');
    assert.equal(unauthInviteDecision.nextRouteKind, 'login');

    // Once authenticated on /login?invite=inv_tok_999, transitions to /app?invite=inv_tok_999 preserving token for auto-join
    const loginInviteRoute = resolveRouteFromLocation('/login', '?invite=inv_tok_999');
    const authedInviteDecision = computeAuthNavigationDecision({
      route: loginInviteRoute,
      authInitializing: false,
      isAuthenticated: true,
    });
    assert.equal(authedInviteDecision.shouldReplaceUrl, true);
    assert.equal(authedInviteDecision.targetUrl, '/app?invite=inv_tok_999');
    assert.equal(authedInviteDecision.nextRouteKind, 'workspace');
  });

  it('13. synchronizes browser History pushState/replaceState without duplicate consecutive entries and supports Back/Forward popstate resolution', () => {
    const pushed: string[] = [];
    const replaced: string[] = [];
    const mockLocation = { pathname: '/', search: '' };
    const mockHistory = {
      pushState: (_data: any, _unused: string, url?: string | URL | null) => {
        const str = String(url || '/');
        pushed.push(str);
        const [p, s] = str.split('?');
        mockLocation.pathname = p;
        mockLocation.search = s ? `?${s}` : '';
      },
      replaceState: (_data: any, _unused: string, url?: string | URL | null) => {
        const str = String(url || '/');
        replaced.push(str);
        const [p, s] = str.split('?');
        mockLocation.pathname = p;
        mockLocation.search = s ? `?${s}` : '';
      },
    };

    // Calling push on current URL '/' is a no-op (prevents duplicate history entries)
    assert.equal(syncBrowserHistoryUrl('/', 'push', mockHistory, mockLocation), false);
    assert.equal(pushed.length, 0);

    // Navigating to /app/crm pushes once
    assert.equal(syncBrowserHistoryUrl('/app/crm', 'push', mockHistory, mockLocation), true);
    assert.deepEqual(pushed, ['/app/crm']);

    // Repeating /app/crm is a no-op
    assert.equal(syncBrowserHistoryUrl('/app/crm', 'push', mockHistory, mockLocation), false);
    assert.equal(pushed.length, 1);

    // Navigating to /app/quotations-invoices pushes second entry
    assert.equal(
      syncBrowserHistoryUrl('/app/quotations-invoices', 'push', mockHistory, mockLocation),
      true
    );
    assert.deepEqual(pushed, ['/app/crm', '/app/quotations-invoices']);

    // Simulate browser Back button (popstate to /app/crm)
    mockLocation.pathname = '/app/crm';
    mockLocation.search = '';
    const backResolved = resolveRouteFromLocation(mockLocation.pathname, mockLocation.search);
    assert.equal(backResolved.kind, 'workspace');
    assert.equal(backResolved.activeModule, 'crm');

    // Simulate replaceState normalization from /dashboard to /app
    mockLocation.pathname = '/dashboard';
    assert.equal(syncBrowserHistoryUrl('/app', 'replace', mockHistory, mockLocation), true);
    assert.deepEqual(replaced, ['/app']);
    assert.equal(normalizePathname('/app//sales-orders/'), '/app/sales-orders');
    assert.equal(
      buildUrlWithParams('/login', { redirectTo: '/app/crm', inviteToken: 'tok_1' }),
      '/login?redirect=%2Fapp%2Fcrm&invite=tok_1'
    );
  });

  it('14. verifies Cloudflare Pages _redirects, NotFoundView, and authenticated LandingPage Continue to Workspace wiring', () => {
    const redirectsFile = fs.readFileSync(
      path.resolve(process.cwd(), 'public/_redirects'),
      'utf8'
    );
    assert.ok(redirectsFile.includes('/* /index.html 200'));

    const appSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/App.tsx'),
      'utf8'
    );
    assert.ok(appSource.includes("routeKind === 'not_found'"));
    assert.ok(appSource.includes('Page or Workspace Module Not Found'));
    assert.ok(appSource.includes('Return to Public Landing Page'));

    const landingSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/LandingPage.tsx'),
      'utf8'
    );
    assert.ok(landingSource.includes('Continue to Workspace'));
    assert.ok(landingSource.includes('firebaseUser'));

    const workspaceCtxSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/context/WorkspaceContext.tsx'),
      'utf8'
    );
    assert.ok(workspaceCtxSource.includes("window.addEventListener('popstate'"));
    assert.ok(workspaceCtxSource.includes('computeAuthNavigationDecision'));
  });
});


