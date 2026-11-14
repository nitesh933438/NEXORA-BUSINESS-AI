import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  TARGET_BREAKPOINT_WIDTHS,
  classifyViewportWidth,
  resolveShellLayoutForWidth,
  isModuleVisibleInNav,
  getVisibleModulesForRole,
  getVisibleCategoriesForRole,
  isValidModuleDestination,
  handleDialogKeyDown,
  lockBodyScroll,
} from '../src/lib/appShell.ts';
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
    assert.ok(appShellSource.includes('getVisibleCategoriesForRole(effectiveRole, isSuperAdmin)'));
    assert.ok(commandPaletteSource.includes('getVisibleModulesForRole('));

    // Three-state theme selector present in both header and mobile drawer
    assert.ok(appShellSource.includes('aria-label="Theme preference selector"'));
    assert.ok(appShellSource.includes('aria-label="Mobile theme preference selector"'));

    // Unlayered :focus-visible in src/index.css
    assert.ok(indexCssSource.includes('outline: 2px solid var(--focus-ring) !important;'));
  });
});
