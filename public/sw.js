/**
 * Service Worker for Comedy Cellar PWA
 */
const CACHE_NAME = 'comedy-cellar-v13';
const STATIC_CACHE = 'comedy-cellar-static-v13';
const DYNAMIC_CACHE = 'comedy-cellar-dynamic-v13';

// This will force the service worker to update when changed
const BUILD_VERSION = '1.2.0';

// Files to cache on install
const STATIC_FILES = [
    '/',
    '/index.html',
    // Note: CSS and main JS are fetched network-first below to avoid stale assets
    '/AutoComplete.js',
    '/favicon.svg',
    '/manifest.json'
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

    // Handle API requests
    if (url.pathname.startsWith('/api/')) {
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
        // Always go to network first for API requests
        const networkResponse = await fetch(request);

        // Don't cache API responses to ensure fresh data
        // Removing the caching here ensures we always get fresh data

        return networkResponse;
    } catch (error) {
        console.log('Network failed, trying cache for:', url.pathname);

        // Fall back to cache
        const cachedResponse = await caches.match(request);
        if (cachedResponse) {
            return cachedResponse;
        }

        // Return offline response for lineup API
        if (url.pathname === '/api/lineup') {
            return new Response(
                JSON.stringify({
                    error: 'Offline - No cached data available',
                    shows: [],
                    totalShows: 0,
                    lastUpdated: null
                }),
                {
                    status: 503,
                    headers: { 'Content-Type': 'application/json' }
                }
            );
        }

        throw error;
    }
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
    if (url.pathname === '/style.css') {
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

    // Network-first for main app scripts to avoid stale JS after deploy
    if (url.pathname === '/script.js' || url.pathname === '/AutoComplete.js') {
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
    const maxAge = 7 * 24 * 60 * 60 * 1000; // 7 days

    for (const request of requests) {
        const response = await cache.match(request);
        const dateHeader = response.headers.get('date');

        if (dateHeader) {
            const responseDate = new Date(dateHeader).getTime();
            if (now - responseDate > maxAge) {
                await cache.delete(request);
            }
        }
    }
}

// Clean up cache periodically
setInterval(cleanupCache, 24 * 60 * 60 * 1000); // Daily
