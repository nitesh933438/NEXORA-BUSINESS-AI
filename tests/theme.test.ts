import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  THEME_STORAGE_KEY,
  ThemePreference,
  ResolvedTheme,
  StorageLike,
  MediaQueryListLike,
  RootElementLike,
  normalizeThemePreference,
  readStoredThemePreference,
  writeStoredThemePreference,
  resolveEffectiveTheme,
  applyResolvedThemeToRoot,
  initializeDocumentTheme,
  subscribeToSystemThemeChanges,
} from '../src/lib/theme.ts';

function createMemoryStorage(initial: Record<string, string> = {}): StorageLike & { store: Record<string, string> } {
  const store: Record<string, string> = { ...initial };
  return {
    store,
    getItem(key: string) {
      return Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null;
    },
    setItem(key: string, value: string) {
      store[key] = String(value);
    },
  };
}

function createMockRoot(): RootElementLike & {
  classes: Set<string>;
  attributes: Record<string, string>;
  style: { colorScheme?: string };
} {
  const classes = new Set<string>();
  const attributes: Record<string, string> = {};
  const style: { colorScheme?: string } = {};

  return {
    classes,
    attributes,
    style,
    classList: {
      add: (...tokens: string[]) => tokens.forEach((t) => classes.add(t)),
      remove: (...tokens: string[]) => tokens.forEach((t) => classes.delete(t)),
      contains: (token: string) => classes.has(token),
    },
    setAttribute(name: string, value: string) {
      attributes[name] = value;
    },
  };
}

function createMockMatchMedia(initialMatches: boolean) {
  let currentMatches = initialMatches;
  const listeners = new Set<(event: { matches: boolean }) => void>();

  const mql: MediaQueryListLike = {
    get matches() {
      return currentMatches;
    },
    addEventListener(type: 'change', listener: (event: { matches: boolean }) => void) {
      if (type === 'change') {
        listeners.add(listener);
      }
    },
    removeEventListener(type: 'change', listener: (event: { matches: boolean }) => void) {
      if (type === 'change') {
        listeners.delete(listener);
      }
    },
  };

  return {
    matchMediaFn: (_query: string) => mql,
    triggerChange(nextMatches: boolean) {
      currentMatches = nextMatches;
      for (const listener of Array.from(listeners)) {
        listener({ matches: nextMatches });
      }
    },
    getListenerCount() {
      return listeners.size;
    },
  };
}

describe('Phase UI-1.2 Global Design System — Theme Resolution & Persistence', () => {
  it('1. resolves light preference to light regardless of OS preference', () => {
    assert.equal(resolveEffectiveTheme('light', false), 'light');
    assert.equal(resolveEffectiveTheme('light', true), 'light');

    const root = createMockRoot();
    applyResolvedThemeToRoot('light', 'light', root);
    assert.equal(root.classes.has('light'), true);
    assert.equal(root.classes.has('dark'), false);
    assert.equal(root.style.colorScheme, 'light');
    assert.equal(root.attributes['data-theme'], 'light');
    assert.equal(root.attributes['data-theme-preference'], 'light');
  });

  it('2. resolves dark preference to dark regardless of OS preference', () => {
    assert.equal(resolveEffectiveTheme('dark', false), 'dark');
    assert.equal(resolveEffectiveTheme('dark', true), 'dark');

    const root = createMockRoot();
    applyResolvedThemeToRoot('dark', 'dark', root);
    assert.equal(root.classes.has('dark'), true);
    assert.equal(root.classes.has('light'), false);
    assert.equal(root.style.colorScheme, 'dark');
    assert.equal(root.attributes['data-theme'], 'dark');
    assert.equal(root.attributes['data-theme-preference'], 'dark');
  });

  it('3. resolves system preference to light when OS prefers light', () => {
    const storage = createMemoryStorage({ [THEME_STORAGE_KEY]: 'system' });
    const media = createMockMatchMedia(false);
    const root = createMockRoot();

    const result = initializeDocumentTheme({
      storage,
      matchMediaFn: media.matchMediaFn,
      rootElement: root,
    });

    assert.equal(result.preference, 'system');
    assert.equal(result.resolvedTheme, 'light');
    assert.equal(root.classes.has('dark'), false);
    assert.equal(root.classes.has('light'), true);
    assert.equal(root.attributes['data-theme'], 'light');
    assert.equal(root.attributes['data-theme-preference'], 'system');
  });

  it('4. resolves system preference to dark when OS prefers dark', () => {
    const storage = createMemoryStorage({ [THEME_STORAGE_KEY]: 'system' });
    const media = createMockMatchMedia(true);
    const root = createMockRoot();

    const result = initializeDocumentTheme({
      storage,
      matchMediaFn: media.matchMediaFn,
      rootElement: root,
    });

    assert.equal(result.preference, 'system');
    assert.equal(result.resolvedTheme, 'dark');
    assert.equal(root.classes.has('dark'), true);
    assert.equal(root.classes.has('light'), false);
    assert.equal(root.attributes['data-theme'], 'dark');
    assert.equal(root.attributes['data-theme-preference'], 'system');
  });

  it('5. safely falls back to system when saved preference is invalid or missing', () => {
    assert.equal(normalizeThemePreference(null), 'system');
    assert.equal(normalizeThemePreference(undefined), 'system');
    assert.equal(normalizeThemePreference(''), 'system');
    assert.equal(normalizeThemePreference('midnight-neon'), 'system');
    assert.equal(normalizeThemePreference('DARK'), 'system');
    assert.equal(normalizeThemePreference(12345), 'system');

    const corruptedStorage = createMemoryStorage({ [THEME_STORAGE_KEY]: 'invalid_theme' });
    assert.equal(readStoredThemePreference(corruptedStorage), 'system');

    const emptyStorage = createMemoryStorage({});
    assert.equal(readStoredThemePreference(emptyStorage), 'system');
  });

  it('6. persists the selected system preference without overwriting it with resolved appearance', () => {
    const storage = createMemoryStorage({ [THEME_STORAGE_KEY]: 'dark' });

    const wroteSystem = writeStoredThemePreference('system', storage);
    assert.equal(wroteSystem, true);
    assert.equal(storage.getItem(THEME_STORAGE_KEY), 'system');
    assert.equal(readStoredThemePreference(storage), 'system');

    // Even when OS prefers dark, stored preference remains 'system'
    const media = createMockMatchMedia(true);
    const root = createMockRoot();
    const init = initializeDocumentTheme({
      storage,
      matchMediaFn: media.matchMediaFn,
      rootElement: root,
    });

    assert.equal(init.preference, 'system');
    assert.equal(init.resolvedTheme, 'dark');
    assert.equal(storage.getItem(THEME_STORAGE_KEY), 'system');
  });

  it('7. handles throwing localStorage safely on both read and write without crashing', () => {
    const throwingStorage: StorageLike = {
      getItem() {
        throw new Error('SecurityError: localStorage disabled');
      },
      setItem() {
        throw new Error('QuotaExceededError / SecurityError');
      },
    };

    assert.doesNotThrow(() => {
      const pref = readStoredThemePreference(throwingStorage);
      assert.equal(pref, 'system');
    });

    assert.doesNotThrow(() => {
      const ok = writeStoredThemePreference('dark', throwingStorage);
      assert.equal(ok, false);
    });

    const media = createMockMatchMedia(true);
    const root = createMockRoot();
    const init = initializeDocumentTheme({
      storage: throwingStorage,
      matchMediaFn: media.matchMediaFn,
      rootElement: root,
    });
    assert.equal(init.preference, 'system');
    assert.equal(init.resolvedTheme, 'dark');
  });

  it('8. updates resolved theme when OS preference changes in system mode and cleans up listeners', () => {
    const storage = createMemoryStorage({ [THEME_STORAGE_KEY]: 'system' });
    const media = createMockMatchMedia(false);
    const root = createMockRoot();
    const observedResolved: ResolvedTheme[] = [];

    const unsubscribe = subscribeToSystemThemeChanges({
      preference: 'system',
      matchMediaFn: media.matchMediaFn,
      rootElement: root,
      onResolvedChange: (resolved) => observedResolved.push(resolved),
    });

    assert.equal(media.getListenerCount(), 1);
    assert.deepEqual(observedResolved, ['light']);
    assert.equal(root.classes.has('dark'), false);

    // Simulate OS switching to dark mode
    media.triggerChange(true);
    assert.deepEqual(observedResolved, ['light', 'dark']);
    assert.equal(root.classes.has('dark'), true);
    assert.equal(root.attributes['data-theme'], 'dark');
    // Saved preference in storage must still be 'system', never overwritten with 'dark'
    assert.equal(storage.getItem(THEME_STORAGE_KEY), 'system');

    // Simulate OS switching back to light mode
    media.triggerChange(false);
    assert.deepEqual(observedResolved, ['light', 'dark', 'light']);
    assert.equal(root.classes.has('dark'), false);
    assert.equal(storage.getItem(THEME_STORAGE_KEY), 'system');

    // Clean up listener and verify no further updates occur
    unsubscribe();
    assert.equal(media.getListenerCount(), 0);
    media.triggerChange(true);
    assert.deepEqual(observedResolved, ['light', 'dark', 'light']);
  });

  it('9. exposes Light / Dark / System mode controls across LandingPage, Auth Gate, and AppShell', () => {
    const landingSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/LandingPage.tsx'),
      'utf8'
    );
    const appShellSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/AppShell.tsx'),
      'utf8'
    );
    const authGateSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/AuthGateView.tsx'),
      'utf8'
    );
    const selectorSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/ui/ThemeModeSelector.tsx'),
      'utf8'
    );

    assert.ok(selectorSource.includes('Light'));
    assert.ok(selectorSource.includes('Dark'));
    assert.ok(selectorSource.includes('System'));
    assert.ok(landingSource.includes('ThemeModeSelector'));
    assert.ok(landingSource.includes('Landing page theme preference selector'));
    assert.ok(landingSource.includes('Footer theme preference selector'));
    assert.ok(authGateSource.includes('Auth screen theme preference selector'));
    assert.ok(appShellSource.includes('onClick={toggleTheme}'));
  });
});
