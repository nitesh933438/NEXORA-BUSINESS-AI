import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  computePaginationState,
  resolveButtonClasses,
  resolveFormFieldAria,
  resolveNextMenuIndex,
  resolveNextTabId,
  resolveSplitPaneVisibility,
  resolveStatusBadgeClasses,
} from '../src/lib/uiComponents.ts';
import { TARGET_BREAKPOINT_WIDTHS } from '../src/lib/appShell.ts';

describe('Phase UI-3 — Universal Responsive Component System', () => {
  describe('1. Button Variants, States & 44x44px Touch Target Enforcement', () => {
    it('supports primary, secondary, outline, ghost, danger, and icon variants with >=44px mobile touch targets', () => {
      const variants = ['primary', 'secondary', 'outline', 'ghost', 'danger', 'icon'] as const;
      for (const variant of variants) {
        const classes = resolveButtonClasses({ variant, size: 'md' });
        assert.ok(
          classes.includes('min-h-[44px]'),
          `Variant ${variant} must enforce min-h-[44px] on mobile`
        );
        if (variant === 'icon') {
          assert.ok(
            classes.includes('min-w-[44px]'),
            'Icon button must enforce min-w-[44px] on mobile'
          );
        }
      }
    });

    it('enforces 44px mobile minimum height even on sm size buttons while allowing compact sm:min-h-[38px] on desktop', () => {
      const smButton = resolveButtonClasses({ variant: 'secondary', size: 'sm' });
      assert.ok(smButton.includes('min-h-[44px]'));
      assert.ok(smButton.includes('sm:min-h-[38px]'));

      const smIcon = resolveButtonClasses({ variant: 'icon', size: 'sm' });
      assert.ok(smIcon.includes('min-w-[44px]'));
      assert.ok(smIcon.includes('min-h-[44px]'));
    });

    it('applies fullWidth, loading, and disabled states deterministically', () => {
      const classes = resolveButtonClasses({
        variant: 'primary',
        fullWidth: true,
        loading: true,
      });
      assert.ok(classes.includes('w-full'));
      assert.ok(classes.includes('opacity-60'));
      assert.ok(classes.includes('pointer-events-none'));
    });
  });

  describe('2. Accessible Form Controls ARIA & Validation Wiring', () => {
    it('computes clean ARIA attributes when no error or description is present', () => {
      const aria = resolveFormFieldAria({
        id: 'org-name',
        required: true,
      });
      assert.equal(aria.inputId, 'org-name');
      assert.equal(aria.labelId, 'org-name-label');
      assert.equal(aria.ariaInvalid, false);
      assert.equal(aria.ariaRequired, true);
      assert.equal(aria.ariaDescribedBy, undefined);
    });

    it('wires descriptionId and errorId into aria-describedby and sets aria-invalid when validation fails', () => {
      const aria = resolveFormFieldAria({
        id: 'customer-email',
        description: 'Used for invoice delivery',
        error: 'Valid email address is required',
        required: true,
      });
      assert.equal(aria.ariaInvalid, true);
      assert.equal(aria.descriptionId, 'customer-email-description');
      assert.equal(aria.errorId, 'customer-email-error');
      assert.equal(
        aria.ariaDescribedBy,
        'customer-email-description customer-email-error'
      );
    });
  });

  describe('3. Responsive Table Pagination & Boundary Math', () => {
    it('handles empty datasets safely without NaN or negative indices', () => {
      const empty = computePaginationState({
        totalItems: 0,
        currentPage: 1,
        pageSize: 10,
      });
      assert.equal(empty.totalItems, 0);
      assert.equal(empty.totalPages, 1);
      assert.equal(empty.currentPage, 1);
      assert.equal(empty.hasPrev, false);
      assert.equal(empty.hasNext, false);
      assert.equal(empty.visibleRangeLabel, '0 of 0');
    });

    it('computes accurate pagination slices and clamps out-of-range page numbers', () => {
      const page1 = computePaginationState({
        totalItems: 25,
        currentPage: 1,
        pageSize: 10,
      });
      assert.equal(page1.totalPages, 3);
      assert.equal(page1.startIndex, 0);
      assert.equal(page1.endIndex, 10);
      assert.equal(page1.hasPrev, false);
      assert.equal(page1.hasNext, true);
      assert.equal(page1.visibleRangeLabel, '1–10 of 25');

      const clampedLast = computePaginationState({
        totalItems: 25,
        currentPage: 99,
        pageSize: 10,
      });
      assert.equal(clampedLast.currentPage, 3);
      assert.equal(clampedLast.startIndex, 20);
      assert.equal(clampedLast.endIndex, 25);
      assert.equal(clampedLast.hasPrev, true);
      assert.equal(clampedLast.hasNext, false);
      assert.equal(clampedLast.visibleRangeLabel, '21–25 of 25');
    });
  });

  describe('4. Keyboard Navigation for Tabs & Dropdown Menus', () => {
    const sampleTabs = [
      { id: 'inbox' },
      { id: 'templates', disabled: true },
      { id: 'config' },
      { id: 'logs' },
    ];

    it('cycles through enabled tabs on ArrowRight, ArrowLeft, Home, and End while skipping disabled tabs', () => {
      assert.equal(resolveNextTabId(sampleTabs, 'inbox', 'ArrowRight'), 'config');
      assert.equal(resolveNextTabId(sampleTabs, 'config', 'ArrowRight'), 'logs');
      assert.equal(resolveNextTabId(sampleTabs, 'logs', 'ArrowRight'), 'inbox');
      assert.equal(resolveNextTabId(sampleTabs, 'inbox', 'ArrowLeft'), 'logs');
      assert.equal(resolveNextTabId(sampleTabs, 'logs', 'Home'), 'inbox');
      assert.equal(resolveNextTabId(sampleTabs, 'inbox', 'End'), 'logs');
      assert.equal(resolveNextTabId(sampleTabs, 'inbox', 'Enter'), null);
    });

    it('cycles through enabled dropdown menu items on ArrowDown, ArrowUp, Home, and End', () => {
      const items = [
        { disabled: false },
        { disabled: true },
        { disabled: false },
      ];
      assert.equal(resolveNextMenuIndex(items, -1, 'ArrowDown'), 0);
      assert.equal(resolveNextMenuIndex(items, 0, 'ArrowDown'), 2);
      assert.equal(resolveNextMenuIndex(items, 2, 'ArrowDown'), 0);
      assert.equal(resolveNextMenuIndex(items, 0, 'ArrowUp'), 2);
      assert.equal(resolveNextMenuIndex(items, 2, 'Home'), 0);
      assert.equal(resolveNextMenuIndex(items, 0, 'End'), 2);
    });
  });

  describe('5. Responsive Master-Detail Split-Pane Behavior Across All 11 Target Widths (320px–1920px)', () => {
    it('prevents side-by-side squeezing on mobile (320–767px) and enables side-by-side split view on tablet/desktop (768–1920px)', () => {
      for (const width of TARGET_BREAKPOINT_WIDTHS) {
        const listModeState = resolveSplitPaneVisibility({
          viewportWidth: width,
          hasActiveSelection: false,
          mobileMode: 'list',
        });
        const detailModeState = resolveSplitPaneVisibility({
          viewportWidth: width,
          hasActiveSelection: true,
          mobileMode: 'detail',
        });

        if (width < 768) {
          // Mobile: never render both panes simultaneously
          assert.equal(listModeState.isSideBySide, false);
          assert.equal(listModeState.showListPane, true);
          assert.equal(listModeState.showDetailPane, false);
          assert.equal(listModeState.showMobileBackButton, false);

          assert.equal(detailModeState.isSideBySide, false);
          assert.equal(detailModeState.showListPane, false);
          assert.equal(detailModeState.showDetailPane, true);
          assert.equal(detailModeState.showMobileBackButton, true);
        } else {
          // Tablet & Desktop: always render both panes side-by-side
          assert.equal(listModeState.isSideBySide, true);
          assert.equal(listModeState.showListPane, true);
          assert.equal(listModeState.showDetailPane, true);
          assert.equal(listModeState.showMobileBackButton, false);

          assert.equal(detailModeState.isSideBySide, true);
          assert.equal(detailModeState.showListPane, true);
          assert.equal(detailModeState.showDetailPane, true);
          assert.equal(detailModeState.showMobileBackButton, false);
        }
      }
    });
  });

  describe('6. Semantic Status Badges & Reusable Component Files Verification', () => {
    it('resolves semantic status badge classes for all 5 tones', () => {
      for (const tone of ['success', 'warning', 'error', 'info', 'neutral'] as const) {
        const cls = resolveStatusBadgeClasses(tone);
        assert.ok(cls.includes('inline-flex'));
      }
    });

    it('verifies all reusable UI component modules exist and export expected primitives', () => {
      const uiDir = path.resolve(process.cwd(), 'src/components/ui');
      const requiredFiles = [
        'Button.tsx',
        'FormControls.tsx',
        'Card.tsx',
        'Table.tsx',
        'Modal.tsx',
        'Tabs.tsx',
        'DropdownMenu.tsx',
        'Feedback.tsx',
        'index.ts',
      ];
      for (const file of requiredFiles) {
        assert.ok(
          fs.existsSync(path.join(uiDir, file)),
          `Missing reusable UI component file: src/components/ui/${file}`
        );
      }

      const aiView = fs.readFileSync(
        path.resolve(process.cwd(), 'src/components/AiAssistantView.tsx'),
        'utf8'
      );
      assert.ok(
        aiView.includes('resolveSplitPaneVisibility'),
        'AiAssistantView must use responsive split-pane state'
      );

      const waView = fs.readFileSync(
        path.resolve(process.cwd(), 'src/components/modules/WhatsAppModuleView.tsx'),
        'utf8'
      );
      assert.ok(
        waView.includes('resolveSplitPaneVisibility'),
        'WhatsAppModuleView must use responsive split-pane state'
      );
      assert.ok(
        waView.includes('<Tabs<TabId>'),
        'WhatsAppModuleView must use accessible responsive Tabs'
      );

      const inventoryView = fs.readFileSync(
        path.resolve(process.cwd(), 'src/components/modules/InventoryPurchaseModuleView.tsx'),
        'utf8'
      );
      assert.equal(
        inventoryView.includes('#111827'),
        false,
        'InventoryPurchaseModuleView must not contain legacy #111827 dark surface colors'
      );
    });

    it('verifies Phase 3B-3 global design tokens, semantic badge CSS parity, SearchInput, Tooltip, and responsive foundation utilities', () => {
      const indexCss = fs.readFileSync(
        path.resolve(process.cwd(), 'src/index.css'),
        'utf8'
      );
      for (const token of [
        '--brand-primary:',
        '--brand-accent:',
        '--bg-page:',
        '--bg-surface:',
        '--bg-elevated:',
        '--bg-muted:',
        '--text-primary:',
        '--text-secondary:',
        '--text-muted:',
        '--text-placeholder:',
        '--border-default:',
        '--border-subtle:',
        '--border-strong:',
        '--status-success-fg:',
        '--status-warning-fg:',
        '--status-error-fg:',
        '--status-info-fg:',
        '--status-neutral-fg:',
        '--radius-sm:',
        '--radius-md:',
        '--radius-lg:',
        '--radius-xl:',
        '--shadow-surface:',
        '--shadow-elevated:',
        '--content-max-width:',
        '.nx-badge-danger',
        '.nx-badge-neutral',
        '.nx-container',
        '.nx-grid-kpi',
        '.nx-form-grid',
        '.nx-table-container',
        '.nx-chart-container',
      ]) {
        assert.ok(
          indexCss.includes(token),
          `Expected src/index.css to define global token/utility: ${token}`
        );
      }

      const formControlsSource = fs.readFileSync(
        path.resolve(process.cwd(), 'src/components/ui/FormControls.tsx'),
        'utf8'
      );
      assert.ok(
        formControlsSource.includes('export const SearchInput'),
        'FormControls.tsx must export reusable SearchInput component'
      );

      const feedbackSource = fs.readFileSync(
        path.resolve(process.cwd(), 'src/components/ui/Feedback.tsx'),
        'utf8'
      );
      assert.ok(
        feedbackSource.includes('export const Tooltip'),
        'Feedback.tsx must export reusable Tooltip component'
      );
    });
  });
});

