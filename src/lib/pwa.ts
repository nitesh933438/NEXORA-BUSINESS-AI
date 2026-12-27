/**
 * NEXORA BUSINESS AI — Progressive Web App (PWA) Lifecycle & Security Helpers
 *
 * Manages:
 * - Service Worker registration & controlled update detection (SKIP_WAITING)
 * - Native install prompt (`beforeinstallprompt`) capture & invocation
 * - Standalone display-mode detection & iOS Safari Add-to-Home-Screen guidance
 * - Online / offline connectivity state
 * - Pure request cache-safety evaluation matching public/sw.js
 */

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms?: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt(): Promise<void>;
}

export type PWAInstallMode = 'standalone' | 'prompt' | 'ios' | 'unsupported';

export interface PWAStateSnapshot {
  isOnline: boolean;
  isStandalone: boolean;
  isIos: boolean;
  hasDeferredPrompt: boolean;
  installMode: PWAInstallMode;
  canInstall: boolean;
  isInstalling: boolean;
  updateAvailable: boolean;
  updateDismissed: boolean;
  swRegistered: boolean;
}

const FORBIDDEN_SW_PREFIXES = [
  '/api/',
  '/auth/',
  '/oauth/',
  '/storage/',
  '/exports/',
  '/webhooks/',
];

const ALLOWED_SW_STATIC_PREFIXES = ['/assets/', '/icons/'];
const ALLOWED_SW_STATIC_EXACT = new Set([
  '/offline.html',
  '/manifest.webmanifest',
  '/icon.svg',
  '/apple-touch-icon.png',
  '/theme-init.js',
]);

/**
 * Pure mirror of public/sw.js cache security rules.
 * Ensures /api/*, authenticated requests, cross-origin requests, and non-GET requests are NEVER cached.
 */
export function isRequestSafeForStaticCache(input: {
  method: string;
  url: string;
  origin: string;
  hasAuthorizationHeader?: boolean;
}): boolean {
  if (input.method.toUpperCase() !== 'GET') return false;
  if (input.hasAuthorizationHeader) return false;

  let parsed: URL;
  try {
    parsed = new URL(input.url, input.origin);
  } catch {
    return false;
  }

  if (parsed.origin !== input.origin) return false;

  for (const prefix of FORBIDDEN_SW_PREFIXES) {
    if (parsed.pathname === prefix.slice(0, -1) || parsed.pathname.startsWith(prefix)) {
      return false;
    }
  }

  if (ALLOWED_SW_STATIC_EXACT.has(parsed.pathname)) {
    return true;
  }

  for (const prefix of ALLOWED_SW_STATIC_PREFIXES) {
    if (parsed.pathname.startsWith(prefix)) {
      return true;
    }
  }

  return false;
}

/**
 * Detects whether the application is currently running in installed standalone PWA mode.
 */
export function detectStandaloneDisplayMode(win?: {
  matchMedia?: (query: string) => { matches: boolean };
  navigator?: { standalone?: boolean };
}): boolean {
  try {
    const targetWin = win !== undefined ? win : typeof window !== 'undefined' ? window : undefined;
    if (!targetWin) return false;

    const nav = targetWin.navigator as (Navigator & { standalone?: boolean }) | { standalone?: boolean } | undefined;
    if (nav && nav.standalone === true) {
      return true;
    }

    if (typeof targetWin.matchMedia === 'function') {
      if (targetWin.matchMedia('(display-mode: standalone)').matches) return true;
      if (targetWin.matchMedia('(display-mode: window-controls-overlay)').matches) return true;
      if (targetWin.matchMedia('(display-mode: minimal-ui)').matches) return true;
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * Detects iOS / iPadOS devices where Safari's Share -> "Add to Home Screen" guidance is required.
 */
export function detectIosDevice(userAgent?: string, maxTouchPoints?: number): boolean {
  try {
    const ua =
      userAgent !== undefined
        ? userAgent
        : typeof navigator !== 'undefined'
          ? navigator.userAgent || ''
          : '';
    const touchPoints =
      maxTouchPoints !== undefined
        ? maxTouchPoints
        : typeof navigator !== 'undefined'
          ? navigator.maxTouchPoints || 0
          : 0;

    if (/iPad|iPhone|iPod/i.test(ua)) {
      return true;
    }
    // iPadOS 13+ reports Macintosh with touch points
    if (/Macintosh/i.test(ua) && touchPoints > 1) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * Resolves the appropriate install UI mode without displaying redundant prompts when already installed.
 */
export function resolvePWAInstallMode(input: {
  isStandalone: boolean;
  hasDeferredPrompt: boolean;
  isIos: boolean;
}): PWAInstallMode {
  if (input.isStandalone) return 'standalone';
  if (input.hasDeferredPrompt) return 'prompt';
  if (input.isIos) return 'ios';
  return 'unsupported';
}

// ---------------------------------------------------------------------------
// Browser Singleton Lifecycle Store
// ---------------------------------------------------------------------------

let initialized = false;
let deferredPromptEvent: BeforeInstallPromptEvent | null = null;
let waitingServiceWorker: ServiceWorker | null = null;
let swRegistration: ServiceWorkerRegistration | null = null;
let reloadScheduled = false;

const listeners = new Set<() => void>();

function buildInitialState(): PWAStateSnapshot {
  const isOnline = typeof navigator !== 'undefined' ? navigator.onLine !== false : true;
  const isStandalone = detectStandaloneDisplayMode();
  const isIos = detectIosDevice();
  const installMode = resolvePWAInstallMode({
    isStandalone,
    hasDeferredPrompt: false,
    isIos,
  });

  return {
    isOnline,
    isStandalone,
    isIos,
    hasDeferredPrompt: false,
    installMode,
    canInstall: installMode === 'prompt' || installMode === 'ios',
    isInstalling: false,
    updateAvailable: false,
    updateDismissed: false,
    swRegistered: false,
  };
}

let currentState: PWAStateSnapshot = buildInitialState();

function emitChange(patch: Partial<PWAStateSnapshot>): void {
  const nextBase = { ...currentState, ...patch };
  const installMode = resolvePWAInstallMode({
    isStandalone: nextBase.isStandalone,
    hasDeferredPrompt: nextBase.hasDeferredPrompt,
    isIos: nextBase.isIos,
  });
  currentState = {
    ...nextBase,
    installMode,
    canInstall: installMode === 'prompt' || installMode === 'ios',
  };
  for (const listener of listeners) {
    listener();
  }
}

export function subscribePWAState(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getPWAStateSnapshot(): PWAStateSnapshot {
  return currentState;
}

export function getPWAServerSnapshot(): PWAStateSnapshot {
  return {
    isOnline: true,
    isStandalone: false,
    isIos: false,
    hasDeferredPrompt: false,
    installMode: 'unsupported',
    canInstall: false,
    isInstalling: false,
    updateAvailable: false,
    updateDismissed: false,
    swRegistered: false,
  };
}

/**
 * Triggers the native browser installation prompt when available.
 * Returns 'accepted', 'dismissed', or 'unavailable'.
 */
export async function triggerPWAInstallPrompt(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  if (!deferredPromptEvent) {
    return 'unavailable';
  }

  emitChange({ isInstalling: true });
  try {
    await deferredPromptEvent.prompt();
    const choice = await deferredPromptEvent.userChoice;
    deferredPromptEvent = null;
    emitChange({
      hasDeferredPrompt: false,
      isInstalling: false,
      isStandalone: choice.outcome === 'accepted' ? true : currentState.isStandalone,
    });
    return choice.outcome;
  } catch {
    emitChange({ isInstalling: false });
    return 'dismissed';
  }
}

/**
 * Sends SKIP_WAITING to the waiting Service Worker to cleanly activate an available app update.
 */
export function applyPWAUpdate(): void {
  if (waitingServiceWorker) {
    waitingServiceWorker.postMessage({ type: 'SKIP_WAITING' });
    return;
  }
  if (swRegistration?.waiting) {
    swRegistration.waiting.postMessage({ type: 'SKIP_WAITING' });
    return;
  }
  if (typeof window !== 'undefined') {
    window.location.reload();
  }
}

export function dismissPWAUpdateBanner(): void {
  emitChange({ updateDismissed: true });
}

function attachRegistrationListeners(reg: ServiceWorkerRegistration): void {
  swRegistration = reg;

  if (reg.waiting && typeof navigator !== 'undefined' && navigator.serviceWorker.controller) {
    waitingServiceWorker = reg.waiting;
    emitChange({ updateAvailable: true, updateDismissed: false });
  }

  reg.addEventListener('updatefound', () => {
    const installing = reg.installing;
    if (!installing) return;

    installing.addEventListener('statechange', () => {
      if (
        installing.state === 'installed' &&
        typeof navigator !== 'undefined' &&
        navigator.serviceWorker.controller
      ) {
        waitingServiceWorker = installing;
        emitChange({ updateAvailable: true, updateDismissed: false });
      }
    });
  });
}

/**
 * Initializes PWA lifecycle listeners and safely registers /sw.js.
 * Gracefully degrades in browsers without Service Worker or install prompt support.
 */
export function initPWALifecycle(): void {
  if (initialized || typeof window === 'undefined') {
    return;
  }
  initialized = true;

  const updateOnlineStatus = () => {
    emitChange({ isOnline: navigator.onLine !== false });
  };

  window.addEventListener('online', updateOnlineStatus);
  window.addEventListener('offline', updateOnlineStatus);

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPromptEvent = event as BeforeInstallPromptEvent;
    emitChange({ hasDeferredPrompt: true });
  });

  window.addEventListener('appinstalled', () => {
    deferredPromptEvent = null;
    emitChange({
      hasDeferredPrompt: false,
      isStandalone: true,
      isInstalling: false,
    });
  });

  try {
    const standaloneMedia = window.matchMedia('(display-mode: standalone)');
    standaloneMedia.addEventListener?.('change', (e) => {
      emitChange({ isStandalone: Boolean(e.matches) });
    });
  } catch {
    // Ignore unsupported matchMedia listeners
  }

  if (
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    (window.isSecureContext ||
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1')
  ) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (reloadScheduled) return;
      reloadScheduled = true;
      window.location.reload();
    });

    const registerNow = () => {
      navigator.serviceWorker
        .register('/sw.js', { scope: '/', updateViaCache: 'none' })
        .then((reg) => {
          emitChange({ swRegistered: true });
          attachRegistrationListeners(reg);

          // Periodically check for updates while user is active online
          window.setInterval(() => {
            if (navigator.onLine) {
              reg.update().catch(() => undefined);
            }
          }, 60 * 60 * 1000);
        })
        .catch(() => {
          // Graceful degradation: app remains 100% functional online without SW
          emitChange({ swRegistered: false });
        });
    };

    if (document.readyState === 'complete') {
      registerNow();
    } else {
      window.addEventListener('load', registerNow, { once: true });
    }
  }
}
