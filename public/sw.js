/**
 * NEXORA BUSINESS AI — Security-Hardened Static-Asset Service Worker
 *
 * SECURITY GUARANTEES:
 * 1. NEVER caches /api/* responses, authenticated responses, Authorization headers,
 *    user/tenant records, tokens, private files, signed R2 URLs, or Firebase requests.
 * 2. ONLY caches public, same-origin static UI shell assets and icons.
 * 3. Serves /offline.html on failed HTML navigation requests while offline.
 * 4. Supports controlled updates via SKIP_WAITING message so active user edits are never interrupted.
 */

const CACHE_PREFIX = 'nexora-static-';
const CACHE_VERSION = 'v1';
const STATIC_CACHE = `${CACHE_PREFIX}${CACHE_VERSION}`;
const OFFLINE_FALLBACK_URL = '/offline.html';

const PRECACHE_URLS = [
  OFFLINE_FALLBACK_URL,
  '/manifest.webmanifest',
  '/icon.svg',
  '/apple-touch-icon.png',
  '/icons/pwa-192x192.png',
  '/icons/pwa-512x512.png',
  '/theme-init.js',
];

const FORBIDDEN_PATH_PREFIXES = [
  '/api/',
  '/auth/',
  '/oauth/',
  '/storage/',
  '/exports/',
  '/webhooks/',
];

const ALLOWED_STATIC_PREFIXES = ['/assets/', '/icons/'];
const ALLOWED_STATIC_EXACT_PATHS = new Set([
  '/offline.html',
  '/manifest.webmanifest',
  '/icon.svg',
  '/apple-touch-icon.png',
  '/theme-init.js',
]);

function isForbiddenPath(pathname) {
  for (const prefix of FORBIDDEN_PATH_PREFIXES) {
    if (pathname === prefix.slice(0, -1) || pathname.startsWith(prefix)) {
      return true;
    }
  }
  return false;
}

function isAllowedStaticAssetRequest(request, url) {
  if (request.method !== 'GET') return false;
  if (url.origin !== self.location.origin) return false;
  if (request.headers && request.headers.has('authorization')) return false;
  if (isForbiddenPath(url.pathname)) return false;

  if (ALLOWED_STATIC_EXACT_PATHS.has(url.pathname)) {
    return true;
  }

  for (const prefix of ALLOWED_STATIC_PREFIXES) {
    if (url.pathname.startsWith(prefix)) {
      return true;
    }
  }

  return false;
}

function isSafeCacheableResponse(response) {
  if (!response || !response.ok || response.status !== 200) return false;
  if (response.type !== 'basic') return false;

  const cacheControl = (response.headers.get('cache-control') || '').toLowerCase();
  if (cacheControl.includes('no-store') || cacheControl.includes('private')) {
    return false;
  }

  if (response.headers.has('set-cookie')) {
    return false;
  }

  return true;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then((cache) =>
      Promise.allSettled(
        PRECACHE_URLS.map((url) =>
          cache.add(new Request(url, { cache: 'reload' })).catch(() => undefined)
        )
      )
    )
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== STATIC_CACHE)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event && event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') {
    return;
  }

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Strictly network-only for cross-origin (Firebase, Google APIs, R2, etc.) and API/private routes
  if (url.origin !== self.location.origin || isForbiddenPath(url.pathname)) {
    return;
  }

  if (request.headers && request.headers.has('authorization')) {
    return;
  }

  // HTML page navigations: always network-first, fall back ONLY to /offline.html when offline
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(async () => {
        const cache = await caches.open(STATIC_CACHE);
        const offlinePage = await cache.match(OFFLINE_FALLBACK_URL);
        if (offlinePage) {
          return offlinePage;
        }
        return new Response('Offline — please reconnect to access NEXORA BUSINESS AI.', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      })
    );
    return;
  }

  // Static UI assets: safe stale-while-revalidate for allowlisted public assets only
  if (isAllowedStaticAssetRequest(request, url)) {
    event.respondWith(
      caches.open(STATIC_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        const networkPromise = fetch(request)
          .then((networkResponse) => {
            if (isSafeCacheableResponse(networkResponse)) {
              cache.put(request, networkResponse.clone()).catch(() => undefined);
            }
            return networkResponse;
          })
          .catch(() => cached);

        return cached || networkPromise;
      })
    );
  }
});
