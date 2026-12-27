import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  detectIosDevice,
  detectStandaloneDisplayMode,
  isRequestSafeForStaticCache,
  resolvePWAInstallMode,
} from '../src/lib/pwa.ts';
import {
  resolveThemeColorHex,
  THEME_COLOR_DARK,
  THEME_COLOR_LIGHT,
} from '../src/lib/theme.ts';
import {
  ALL_DEVICE_BREAKPOINT_WIDTHS,
  classifyViewportWidth,
  resolveShellLayoutForWidth,
  TARGET_BREAKPOINT_WIDTHS,
} from '../src/lib/appShell.ts';
import { NEXORA_MODULES } from '../src/config/modules.ts';

function readPngDimensions(filePath: string): { width: number; height: number } {
  const buf = fs.readFileSync(filePath);
  const pngSig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  assert.ok(buf.length >= 24, `PNG file too small: ${filePath}`);
  assert.equal(buf.subarray(0, 8).equals(pngSig), true, `Invalid PNG signature: ${filePath}`);
  assert.equal(buf.subarray(12, 16).toString('ascii'), 'IHDR', `Missing IHDR chunk: ${filePath}`);
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

describe('Phase UI-PWA — Premium Responsive UI & Installable PWA Verification', () => {
  describe('1. Web App Manifest, Required Icons & iOS Metadata', () => {
    it('validates public/manifest.webmanifest required installability fields and separate any/maskable icons', () => {
      const manifestPath = path.resolve(process.cwd(), 'public/manifest.webmanifest');
      assert.ok(fs.existsSync(manifestPath), 'public/manifest.webmanifest must exist');

      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      assert.equal(manifest.id, '/');
      assert.equal(manifest.name, 'NEXORA BUSINESS AI');
      assert.equal(manifest.short_name, 'NEXORA');
      assert.ok(manifest.short_name.length <= 12, 'short_name must be <= 12 characters');
      assert.equal(manifest.start_url, '/');
      assert.equal(manifest.scope, '/');
      assert.equal(manifest.display, 'standalone');
      assert.ok(typeof manifest.theme_color === 'string' && manifest.theme_color.startsWith('#'));
      assert.ok(
        typeof manifest.background_color === 'string' && manifest.background_color.startsWith('#')
      );
      assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 4);

      // Ensure no icon entry combines "any maskable"
      for (const icon of manifest.icons) {
        assert.notEqual(
          String(icon.purpose || '').trim(),
          'any maskable',
          'Never combine "any maskable" in a single icon entry'
        );
        const relPath = String(icon.src || '').replace(/^\//, '');
        const absPath = path.resolve(process.cwd(), 'public', relPath);
        assert.ok(fs.existsSync(absPath), `Manifest icon file must exist: public/${relPath}`);

        if (icon.type === 'image/png') {
          const [expectedW, expectedH] = String(icon.sizes).split('x').map(Number);
          const dims = readPngDimensions(absPath);
          assert.equal(dims.width, expectedW, `PNG width mismatch for ${icon.src}`);
          assert.equal(dims.height, expectedH, `PNG height mismatch for ${icon.src}`);
        }
      }

      // Required sizes & purposes
      const hasAny192 = manifest.icons.some(
        (i: any) => i.sizes === '192x192' && i.purpose === 'any' && i.type === 'image/png'
      );
      const hasAny512 = manifest.icons.some(
        (i: any) => i.sizes === '512x512' && i.purpose === 'any' && i.type === 'image/png'
      );
      const hasMaskable192 = manifest.icons.some(
        (i: any) => i.sizes === '192x192' && i.purpose === 'maskable' && i.type === 'image/png'
      );
      const hasMaskable512 = manifest.icons.some(
        (i: any) => i.sizes === '512x512' && i.purpose === 'maskable' && i.type === 'image/png'
      );
      assert.equal(hasAny192, true);
      assert.equal(hasAny512, true);
      assert.equal(hasMaskable192, true);
      assert.equal(hasMaskable512, true);
    });

    it('validates 180x180 PNG apple-touch-icon and index.html PWA/iOS meta tags', () => {
      const appleIconPath = path.resolve(process.cwd(), 'public/apple-touch-icon.png');
      assert.ok(fs.existsSync(appleIconPath), 'public/apple-touch-icon.png must exist');
      const dims = readPngDimensions(appleIconPath);
      assert.deepEqual(dims, { width: 180, height: 180 });

      const indexHtml = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
      assert.ok(indexHtml.includes('viewport-fit=cover'));
      assert.ok(indexHtml.includes('<link rel="manifest" href="/manifest.webmanifest"'));
      assert.ok(indexHtml.includes('<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png"'));
      assert.ok(indexHtml.includes('<link rel="icon" type="image/svg+xml" href="/icon.svg"'));
      assert.ok(indexHtml.includes('name="theme-color"'));
      assert.ok(indexHtml.includes('name="apple-mobile-web-app-capable" content="yes"'));
      assert.ok(indexHtml.includes('name="apple-mobile-web-app-title" content="NEXORA"'));
    });
  });

  describe('2. Service Worker Security & Offline Fallback Guarantees', () => {
    const ORIGIN = 'https://nexora.example.com';

    it('strictly refuses to cache /api/*, authenticated requests, mutations, and cross-origin endpoints', () => {
      const forbiddenRequests = [
        { method: 'GET', url: '/api/health', origin: ORIGIN },
        { method: 'GET', url: '/api/organizations/1/bundle', origin: ORIGIN },
        { method: 'GET', url: '/api/organizations/1/invoices', origin: ORIGIN },
        { method: 'POST', url: '/api/organizations/1/customers', origin: ORIGIN },
        { method: 'DELETE', url: '/api/organizations/1/storage/99', origin: ORIGIN },
        { method: 'GET', url: '/auth/callback', origin: ORIGIN },
        { method: 'GET', url: '/exports/report.csv', origin: ORIGIN },
        { method: 'GET', url: '/storage/private-file.pdf', origin: ORIGIN },
        { method: 'GET', url: '/assets/app.js', origin: ORIGIN, hasAuthorizationHeader: true },
        { method: 'POST', url: '/assets/app.js', origin: ORIGIN },
        { method: 'GET', url: 'https://identitytoolkit.googleapis.com/v1/accounts', origin: ORIGIN },
        { method: 'GET', url: 'https://r2.cloudflarestorage.com/bucket/invoice.pdf', origin: ORIGIN },
        { method: 'GET', url: '/app/crm', origin: ORIGIN },
      ];

      for (const req of forbiddenRequests) {
        assert.equal(
          isRequestSafeForStaticCache(req),
          false,
          `Request must NEVER be cached by SW: ${req.method} ${req.url}`
        );
      }
    });

    it('allows caching only for allowlisted same-origin public static assets', () => {
      const allowedRequests = [
        { method: 'GET', url: '/assets/index-abc123.js', origin: ORIGIN },
        { method: 'GET', url: '/assets/index-abc123.css', origin: ORIGIN },
        { method: 'GET', url: '/icons/pwa-192x192.png', origin: ORIGIN },
        { method: 'GET', url: '/icons/pwa-512x512.png', origin: ORIGIN },
        { method: 'GET', url: '/icon.svg', origin: ORIGIN },
        { method: 'GET', url: '/apple-touch-icon.png', origin: ORIGIN },
        { method: 'GET', url: '/manifest.webmanifest', origin: ORIGIN },
        { method: 'GET', url: '/offline.html', origin: ORIGIN },
        { method: 'GET', url: '/theme-init.js', origin: ORIGIN },
      ];

      for (const req of allowedRequests) {
        assert.equal(
          isRequestSafeForStaticCache(req),
          true,
          `Static asset should be eligible for SW static cache: ${req.url}`
        );
      }
    });

    it('verifies public/sw.js enforces API/auth bypass, no-store/private checks, SKIP_WAITING, and /offline.html fallback', () => {
      const swSource = fs.readFileSync(path.resolve(process.cwd(), 'public/sw.js'), 'utf8');
      assert.ok(swSource.includes("'/api/'"));
      assert.ok(swSource.includes("has('authorization')"));
      assert.ok(swSource.includes("includes('no-store')"));
      assert.ok(swSource.includes("includes('private')"));
      assert.ok(swSource.includes("has('set-cookie')"));
      assert.ok(swSource.includes("event.data.type === 'SKIP_WAITING'"));
      assert.ok(swSource.includes("'/offline.html'"));
      assert.ok(swSource.includes('caches.delete(key)'));

      const offlineHtml = fs.readFileSync(path.resolve(process.cwd(), 'public/offline.html'), 'utf8');
      assert.ok(offlineHtml.includes('NEXORA BUSINESS AI'));
      assert.ok(offlineHtml.includes('Try Reconnecting'));
      assert.ok(offlineHtml.includes("window.addEventListener('online'"));
      assert.ok(offlineHtml.includes('safe-area-inset-top'));
    });

    it('verifies Express production server sets proper MIME and no-cache headers for manifest and service worker', () => {
      const serverSource = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
      assert.ok(serverSource.includes("application/manifest+json; charset=utf-8"));
      assert.ok(serverSource.includes("no-cache, no-store, must-revalidate"));
      assert.ok(serverSource.includes("'Service-Worker-Allowed', '/'"));
    });
  });

  describe('3. Install Prompt, Standalone Mode, iOS Detection & Theme-Color Sync', () => {
    it('detects standalone mode across display-mode media queries and iOS navigator.standalone', () => {
      assert.equal(
        detectStandaloneDisplayMode({
          matchMedia: (q) => ({ matches: q === '(display-mode: standalone)' }),
        }),
        true
      );
      assert.equal(
        detectStandaloneDisplayMode({
          navigator: { standalone: true },
        }),
        true
      );
      assert.equal(
        detectStandaloneDisplayMode({
          matchMedia: () => ({ matches: false }),
          navigator: { standalone: false },
        }),
        false
      );
    });

    it('detects iPhone and iPadOS devices accurately while excluding desktop/Android UAs', () => {
      assert.equal(
        detectIosDevice(
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15',
          5
        ),
        true
      );
      assert.equal(
        detectIosDevice(
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15',
          5
        ),
        true
      );
      assert.equal(
        detectIosDevice(
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/125.0.0.0',
          0
        ),
        false
      );
      assert.equal(
        detectIosDevice(
          'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/125.0.0.0',
          5
        ),
        false
      );
    });

    it('resolves install mode cleanly and hides prompts when already installed in standalone mode', () => {
      assert.equal(
        resolvePWAInstallMode({ isStandalone: true, hasDeferredPrompt: true, isIos: true }),
        'standalone'
      );
      assert.equal(
        resolvePWAInstallMode({ isStandalone: false, hasDeferredPrompt: true, isIos: false }),
        'prompt'
      );
      assert.equal(
        resolvePWAInstallMode({ isStandalone: false, hasDeferredPrompt: false, isIos: true }),
        'ios'
      );
      assert.equal(
        resolvePWAInstallMode({ isStandalone: false, hasDeferredPrompt: false, isIos: false }),
        'unsupported'
      );
    });

    it('synchronizes Light and Dark theme-color hex values for browser/PWA chrome', () => {
      assert.equal(resolveThemeColorHex('light'), THEME_COLOR_LIGHT);
      assert.equal(resolveThemeColorHex('dark'), THEME_COLOR_DARK);

      const themeInit = fs.readFileSync(path.resolve(process.cwd(), 'public/theme-init.js'), 'utf8');
      assert.ok(themeInit.includes('data-nexora-theme-color'));
    });
  });

  describe('4. Responsive Breakpoint Matrix, Motion Polish & Module Safeguards', () => {
    it('verifies all 11 device widths (320px to 1920px) resolve clean layout tiers with zero desktop/mobile conflict', () => {
      assert.equal(TARGET_BREAKPOINT_WIDTHS.length, 11);
      for (const width of TARGET_BREAKPOINT_WIDTHS) {
        const tier = classifyViewportWidth(width);
        const layout = resolveShellLayoutForWidth(width);
        if (width < 768) {
          assert.equal(tier, 'mobile');
          assert.equal(layout.mobileDrawerAvailable, true);
          assert.equal(layout.persistentSidebarVisible, false);
        } else if (width < 1280) {
          assert.equal(tier, 'tablet');
          assert.equal(layout.persistentSidebarVisible, true);
          assert.equal(layout.mobileDrawerAvailable, false);
        } else {
          assert.equal(tier, 'desktop');
          assert.equal(layout.persistentSidebarVisible, true);
          assert.equal(layout.defaultSidebarCollapsed, false);
        }
      }
    });

    it('verifies compositor-only motion utilities, skeleton shimmer, and prefers-reduced-motion rules in src/index.css', () => {
      const css = fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf8');
      for (const token of [
        '.nx-backdrop-enter',
        '.nx-modal-enter',
        '.nx-drawer-left-enter',
        '.nx-drawer-right-enter',
        '.nx-popover-enter',
        '.nx-toast-enter',
        '.nx-skeleton',
        '.nx-card-interactive',
        'prefers-reduced-motion: reduce',
        'safe-area-inset-top',
        'safe-area-inset-bottom',
      ]) {
        assert.ok(css.includes(token), `Expected src/index.css to contain ${token}`);
      }
    });

    it('verifies all 20 business modules remain registered and module table/chart overflow fixes are in place', () => {
      assert.equal(NEXORA_MODULES.length, 20);

      const qiSource = fs.readFileSync(
        path.resolve(process.cwd(), 'src/components/modules/QuotationsInvoicesModuleView.tsx'),
        'utf8'
      );
      assert.ok(qiSource.includes('nx-table-container overflow-x-auto w-full'));

      const waSource = fs.readFileSync(
        path.resolve(process.cwd(), 'src/components/modules/WhatsAppModuleView.tsx'),
        'utf8'
      );
      assert.ok(waSource.includes('h-56 w-full min-w-0 nx-chart-container'));

      const appSource = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
      assert.ok(appSource.includes('<PWABanners />'));

      const mainSource = fs.readFileSync(path.resolve(process.cwd(), 'src/main.tsx'), 'utf8');
      assert.ok(mainSource.includes('initPWALifecycle()'));
    });

    it('verifies all 16 device breakpoints (320px–2560px ultra-wide), 44px mobile header touch targets, shared Help Modal, and standalone PWA polish', () => {
      assert.deepEqual(
        [...ALL_DEVICE_BREAKPOINT_WIDTHS],
        [320, 360, 375, 390, 430, 480, 640, 768, 820, 1024, 1280, 1366, 1440, 1600, 1920, 2560]
      );

      for (const width of ALL_DEVICE_BREAKPOINT_WIDTHS) {
        const layout = resolveShellLayoutForWidth(width);
        assert.equal(layout.width, width);
        assert.equal(layout.isUltrawide, width >= 1920);
        assert.equal(layout.contentMaxWidthPx, width >= 1920 ? 1680 : 1600);
        if (width < 768) {
          assert.equal(layout.tier, 'mobile');
          assert.equal(layout.mobileDrawerAvailable, true);
        } else if (width < 1280) {
          assert.equal(layout.tier, 'tablet');
          assert.equal(layout.persistentSidebarVisible, true);
        } else {
          assert.equal(layout.tier, 'desktop');
          assert.equal(layout.persistentSidebarVisible, true);
        }
      }

      const appShellSrc = fs.readFileSync(
        path.resolve(process.cwd(), 'src/components/AppShell.tsx'),
        'utf8'
      );
      assert.ok(appShellSrc.includes("import { Modal } from './ui/Modal.tsx';"));
      assert.ok(appShellSrc.includes('title="NEXORA Role Governance & Workspace Guide"'));
      assert.equal(
        appShellSrc.includes('transition-[width]'),
        false,
        'Desktop sidebar must avoid layout-thrashing width transitions'
      );
      assert.ok(
        appShellSrc.includes('nx-header nx-safe-top nx-safe-x'),
        'AppShell header must apply safe-area padding outside fixed inner bar height'
      );
      assert.ok(
        appShellSrc.includes('max-w-[1680px]'),
        'AppShell main content container must cap ultra-wide expansion cleanly'
      );
      assert.equal(
        appShellSrc.includes('min-w-[36px] min-h-[36px]'),
        false,
        'Mobile header buttons must meet >=44px touch target requirements'
      );

      const css = fs.readFileSync(path.resolve(process.cwd(), 'src/index.css'), 'utf8');
      assert.ok(css.includes('@media (display-mode: standalone)'));
      assert.ok(css.includes('overscroll-behavior-y: none'));
    });
  });
});
