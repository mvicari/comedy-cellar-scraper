/**
 * Service Worker for Comedy Cellar PWA
 */
const STATIC_CACHE = 'comedy-cellar-static-v25';
const DYNAMIC_CACHE = 'comedy-cellar-dynamic-v25';
const API_TIMEOUT_MS = 8000;
const CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const CACHE_CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000;

let lastCacheCleanupAt = 0;
let cacheCleanupPromise = null;

// This will force the service worker to update when changed
const BUILD_VERSION = '7.0.1';

// Files to cache on install
const STATIC_FILES = [
    '/',
    '/index.html',
    '/lineup.json',
    // Versioned entry assets and their imports support a complete first offline
    // load. Keep these ?v= values identical to index.html and script.js imports.
    '/styles/markdown.css?v=7.0.1',
    '/AutoComplete.js?v=7.0.1',
    '/script.js?v=7.0.1',
    '/modules/date-utils.mjs?v=7.0.1',
    '/modules/show-utils.mjs?v=7.0.1',
    '/modules/browser-services.mjs?v=7.0.1',
    '/celebrity-pseudonyms.json',
    '/favicon.svg',
    '/manifest.json?v=7.0.1'
];

// Install event
self.addEventListener('install', (event) => {
    console.log('Service Worker installing...');

    event.waitUntil(
        caches.open(STATIC_CACHE)
            .then((cache) => {
                console.log('Caching static files');
                return cache.addAll(STATIC_FILES);
            })
            .then(() => {
                console.log('Service Worker installed');
                return self.skipWaiting();
            })
            .catch((error) => {
                console.error('Service Worker installation failed:', error);
            })
    );
});

// Activate event
self.addEventListener('activate', (event) => {
    console.log('Service Worker activating...');

    event.waitUntil(
        caches.keys()
            .then((cacheNames) => {
                return Promise.all(
                    cacheNames.map((cacheName) => {
                        // Delete ALL previous caches to ensure fresh data
                        if (cacheName !== STATIC_CACHE && cacheName !== DYNAMIC_CACHE) {
                            console.log('Deleting old cache:', cacheName);
                            return caches.delete(cacheName);
                        }
                    })
                );
            })
            .then(() => maybeCleanupCache(true))
            .then(() => {
                console.log('Service Worker activated and caches cleaned');
                return self.clients.claim();
            })
    );
});

// Message event handler - allows the main page to communicate with the service worker
self.addEventListener('message', (event) => {
    if (event.data && event.data.action === 'skipWaiting') {
        self.skipWaiting();
    }

    if (event.data && event.data.action === 'clearCache') {
        event.waitUntil(
            caches.keys().then(cacheNames => {
                return Promise.all(
                    cacheNames.map(cacheName => {
                        console.log('Clearing cache:', cacheName);
                        return caches.delete(cacheName);
                    })
                );
            }).then(() => {
                console.log('All caches cleared successfully');
                // Notify the client that caches were cleared
                if (event.source) {
                    event.source.postMessage({
                        action: 'cacheCleared',
                        success: true
                    });
                }
            })
        );
    }
});

// Fetch event
self.addEventListener('fetch', (event) => {
    const { request } = event;
    const url = new URL(request.url);

    const isAdminRequest = url.pathname.startsWith('/admin');
    const isApiRequest = url.pathname === '/api' || url.pathname.startsWith('/api/');
    const isCacheableLineupRequest = request.method === 'GET' && url.pathname === '/api/lineup';

    // Authentication/session responses and non-lineup API data must remain
    // entirely outside service-worker caching. Returning without respondWith
    // delegates the request directly to the browser's normal network stack.
    if (isAdminRequest || (isApiRequest && !isCacheableLineupRequest)) {
        return;
    }

    // Service workers may be stopped at any time, so do periodic maintenance
    // opportunistically during real events rather than relying on setInterval.
    event.waitUntil(maybeCleanupCache());

    // Only lineup GETs are safe to cache. Other API requests pass through.
    if (isCacheableLineupRequest) {
        event.respondWith(handleAPIRequest(request));
        return;
    }

    // Handle static files
    if (request.method === 'GET') {
        event.respondWith(handleStaticRequest(request));
        return;
    }

    // Let other requests pass through
    event.respondWith(fetch(request));
});

/**
 * Handle API requests with caching strategy
 */
async function handleAPIRequest(request) {
    const url = new URL(request.url);

    try {
        const networkResponse = await fetchWithTimeout(request, API_TIMEOUT_MS);

        if (networkResponse && networkResponse.ok) {
            // Cache by the complete Request URL. Query variants (date, location,
            // pagination, etc.) therefore never overwrite or satisfy each other.
            const cache = await caches.open(DYNAMIC_CACHE);
            await cache.put(request, networkResponse.clone());
        }

        // A server-side outage should use the same stale-data path as a lost
        // connection. Client errors remain visible because cached data cannot
        // make an invalid query valid.
        if (networkResponse.status >= 500) {
            throw new Error(`Lineup API unavailable (HTTP ${networkResponse.status})`);
        }

        return networkResponse;
    } catch (error) {
        console.log('Network failed, trying cache for:', url.href);

        // Match the complete request, including its search string.
        const cachedResponse = await caches.match(request, { ignoreSearch: false });
        if (cachedResponse) {
            return responseWithOfflineMetadata(cachedResponse, 'api-cache');
        }

        // The static file is a canonical, unfiltered fallback. It is never
        // inserted under an API query key, which keeps query caches coherent.
        const staticResponse = await caches.match('/lineup.json');
        if (staticResponse) {
            try {
                return await createStaticLineupFallback(staticResponse, url);
            } catch (staticError) {
                console.warn('Cached static lineup could not be read:', staticError);
            }
        }

        return new Response(
            JSON.stringify({
                error: 'Offline - No cached lineup data available',
                offline: true,
                stale: true,
                source: 'none',
                shows: [],
                totalShows: 0,
                lastUpdated: null
            }),
            {
                status: 503,
                headers: {
                    'Content-Type': 'application/json',
                    'X-Service-Worker-Source': 'none',
                    'X-Data-Stale': 'true'
                }
            }
        );
    }
}

/**
 * Fetch with a finite deadline so a degraded connection reaches cached data.
 */
async function fetchWithTimeout(request, timeoutMs) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    try {
        return await fetch(request, { signal: controller.signal });
    } finally {
        clearTimeout(timeout);
    }
}

/**
 * Preserve the cached body/status while making stale/offline provenance clear.
 */
function responseWithOfflineMetadata(response, source) {
    const headers = new Headers(response.headers);
    headers.set('X-Service-Worker-Source', source);
    headers.set('X-Data-Stale', 'true');

    return new Response(response.clone().body, {
        status: response.status,
        statusText: response.statusText,
        headers
    });
}

/**
 * Shape the canonical static lineup like the requested API variant. This
 * prevents an offline filtered/paginated request from silently receiving the
 * complete unfiltered dataset.
 */
async function createStaticLineupFallback(response, requestUrl) {
    const data = await response.clone().json();
    const date = requestUrl.searchParams.get('date');
    const location = requestUrl.searchParams.get('location');
    const hasPagination = requestUrl.searchParams.has('page') || requestUrl.searchParams.has('limit');
    let shows = Array.isArray(data.shows) ? data.shows : [];

    if (date) {
        shows = shows.filter(show => {
            const showDate = String(show.displayDate || show.date || '');
            return showDate === date || showDate.startsWith(date);
        });
    }

    if (location) {
        const normalizedLocation = location.toLowerCase();
        shows = shows.filter(show =>
            String(show.venue || '').toLowerCase() === normalizedLocation ||
            String(show.location || '').toLowerCase().includes(normalizedLocation) ||
            String(show.city || '').toLowerCase() === normalizedLocation ||
            String(show.cityCode || '').toLowerCase() === normalizedLocation
        );
    }

    const totalShows = shows.length;
    let pagination;
    if (hasPagination) {
        const requestedPage = Number.parseInt(requestUrl.searchParams.get('page'), 10);
        const requestedLimit = Number.parseInt(requestUrl.searchParams.get('limit'), 10);
        const page = Number.isInteger(requestedPage) && requestedPage >= 1 ? requestedPage : 1;
        const limit = Number.isInteger(requestedLimit) && requestedLimit >= 1 && requestedLimit <= 100
            ? requestedLimit
            : 20;
        const totalPages = Math.ceil(totalShows / limit);
        const currentPage = Math.min(page, totalPages || 1);
        const startIndex = (currentPage - 1) * limit;
        shows = shows.slice(startIndex, startIndex + limit);
        pagination = {
            page: currentPage,
            limit,
            totalPages,
            hasNextPage: currentPage < totalPages,
            hasPrevPage: currentPage > 1
        };
    }

    const body = {
        ...data,
        shows,
        totalShows,
        filters: {
            date: date || null,
            location: location || null
        },
        offline: true,
        stale: true,
        source: 'static-fallback'
    };
    if (pagination) body.pagination = pagination;
    else delete body.pagination;

    const headers = new Headers(response.headers);
    headers.set('Content-Type', 'application/json');
    headers.set('X-Service-Worker-Source', 'static-fallback');
    headers.set('X-Data-Stale', 'true');
    headers.delete('Content-Length');
    headers.delete('Content-Encoding');
    headers.delete('ETag');

    return new Response(JSON.stringify(body), { status: 200, headers });
}

/**
 * Handle static file requests
 */
async function handleStaticRequest(request) {
    const url = new URL(request.url);

    // Network-first for HTML navigations to ensure latest deploy is shown
    if (request.mode === 'navigate' || request.destination === 'document' || url.pathname === '/' || url.pathname.endsWith('/index.html')) {
        try {
            const networkResponse = await fetch(request);
            if (networkResponse && networkResponse.ok) {
                const cache = await caches.open(DYNAMIC_CACHE);
                cache.put(request, networkResponse.clone());
            }
            return networkResponse;
        } catch (error) {
            const cached = await caches.match(request);
            if (cached) return cached;
            return caches.match('/index.html');
        }
    }

    // Network-first for CSS to avoid stale styles after deploy
    if (url.pathname.startsWith('/styles/')) {
        try {
            const networkResponse = await fetch(request, { cache: 'no-cache' });
            if (networkResponse && networkResponse.ok) {
                const cache = await caches.open(DYNAMIC_CACHE);
                cache.put(request, networkResponse.clone());
            }
            return networkResponse;
        } catch (error) {
            const cached = await caches.match(request);
            if (cached) return cached;
            throw error;
        }
    }

    // Network-first for main app scripts to avoid stale JS after deploy, and
    // for JSON data (lineup.json fallback, pseudonyms, manifest), which would
    // otherwise be served from the install-time precache indefinitely
    if (
        url.pathname === '/script.js' ||
        url.pathname === '/AutoComplete.js' ||
        url.pathname.startsWith('/modules/') ||
        url.pathname.endsWith('.json')
    ) {
        try {
            const networkResponse = await fetch(request, { cache: 'no-cache' });
            if (networkResponse && networkResponse.ok) {
                const cache = await caches.open(DYNAMIC_CACHE);
                cache.put(request, networkResponse.clone());
            }
            return networkResponse;
        } catch (error) {
            const cached = await caches.match(request);
            if (cached) return cached;
            throw error;
        }
    }

    // Cache-first for other static assets
    const cachedResponse = await caches.match(request);
    if (cachedResponse) {
        return cachedResponse;
    }

    try {
        // Fall back to network
        const networkResponse = await fetch(request);

        if (networkResponse.ok) {
            // Cache successful responses
            const cache = await caches.open(DYNAMIC_CACHE);
            cache.put(request, networkResponse.clone());
        }

        return networkResponse;
    } catch (error) {
        // Return offline page for navigation requests
        if (request.mode === 'navigate') {
            return caches.match('/index.html');
        }

        throw error;
    }
}

/**
 * Handle background sync
 */
self.addEventListener('sync', (event) => {
    if (event.tag === 'background-sync') {
        event.waitUntil(doBackgroundSync());
    }
});

/**
 * Perform background sync
 */
async function doBackgroundSync() {
    try {
        // Sync analytics data
        await syncAnalytics();

        // Update lineup cache
        await updateLineupCache();

        console.log('Background sync completed');
    } catch (error) {
        console.error('Background sync failed:', error);
    }
}

/**
 * Sync analytics data
 */
async function syncAnalytics() {
    const cache = await caches.open(DYNAMIC_CACHE);
    const requests = await cache.keys();

    for (const request of requests) {
        if (request.url.includes('/api/analytics')) {
            try {
                await fetch(request);
                await cache.delete(request);
            } catch (error) {
                console.error('Failed to sync analytics:', error);
            }
        }
    }
}

/**
 * Update lineup cache
 */
async function updateLineupCache() {
    try {
        const response = await fetch('/api/lineup');
        if (response.ok) {
            const cache = await caches.open(DYNAMIC_CACHE);
            await cache.put('/api/lineup', response);
        }
    } catch (error) {
        console.error('Failed to update lineup cache:', error);
    }
}

/**
 * Handle push notifications
 */
self.addEventListener('push', (event) => {
    if (!event.data) return;
    let data = {};
    try {
        data = event.data.json();
    } catch (_) {
        data = { title: 'Comedy Cellar Lineups', body: event.data.text() };
    }

    event.waitUntil(
        self.registration.showNotification(data.title || 'Comedy Cellar Lineups', {
            body: data.body || '',
            icon: '/og-image.png',
            vibrate: [100, 50, 100],
            data: { url: data.url || '/' }
        })
    );
});

/**
 * Handle notification clicks: focus an open tab or open the target URL
 */
self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    const url = (event.notification.data && event.notification.data.url) || '/';

    event.waitUntil(
        clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
            for (const client of windowClients) {
                if ('focus' in client) {
                    client.navigate(url);
                    return client.focus();
                }
            }
            return clients.openWindow(url);
        })
    );
});

/**
 * Handle message from main thread
 */
self.addEventListener('message', (event) => {
    const { type, data } = event.data;

    switch (type) {
        case 'SKIP_WAITING':
            self.skipWaiting();
            break;
        case 'CACHE_URLS':
            cacheUrls(data.urls);
            break;
        case 'CLEAR_CACHE':
            clearCache(data.cacheName);
            break;
    }
});

/**
 * Cache additional URLs
 */
async function cacheUrls(urls) {
    const cache = await caches.open(DYNAMIC_CACHE);
    await cache.addAll(urls);
}

/**
 * Clear specific cache
 */
async function clearCache(cacheName) {
    await caches.delete(cacheName);
}

/**
 * Clean up old cache entries
 */
async function cleanupCache() {
    const cache = await caches.open(DYNAMIC_CACHE);
    const requests = await cache.keys();

    const now = Date.now();
    for (const request of requests) {
        const response = await cache.match(request);
        if (!response) continue;
        const dateHeader = response.headers.get('date');

        if (dateHeader) {
            const responseDate = new Date(dateHeader).getTime();
            if (Number.isFinite(responseDate) && now - responseDate > CACHE_MAX_AGE_MS) {
                await cache.delete(request);
            }
        }
    }

    lastCacheCleanupAt = now;
}

/**
 * Avoid scanning the cache on every fetch while remaining lifecycle-safe.
 */
async function maybeCleanupCache(force = false) {
    if (!force && Date.now() - lastCacheCleanupAt < CACHE_CLEANUP_INTERVAL_MS) return;
    if (!cacheCleanupPromise) {
        cacheCleanupPromise = cleanupCache()
            .catch(error => console.warn('Cache cleanup failed:', error))
            .finally(() => { cacheCleanupPromise = null; });
    }
    await cacheCleanupPromise;
}

// Expose focused seams to the Node test suite without affecting browser use.
if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        STATIC_CACHE,
        STATIC_FILES,
        DYNAMIC_CACHE,
        handleAPIRequest,
        handleStaticRequest,
        fetchWithTimeout,
        responseWithOfflineMetadata,
        createStaticLineupFallback,
        cleanupCache,
        maybeCleanupCache
    };
}
