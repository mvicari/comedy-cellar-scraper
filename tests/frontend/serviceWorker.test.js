const path = require('path');

const serviceWorkerPath = path.resolve(__dirname, '../../public/sw.js');

function requestKey(request) {
    return typeof request === 'string' ? request : request.url;
}

function createCacheStorage() {
    const stores = new Map();

    const open = jest.fn(async (name) => {
        if (!stores.has(name)) stores.set(name, new Map());
        const store = stores.get(name);

        return {
            addAll: jest.fn(async () => {}),
            put: jest.fn(async (request, response) => {
                store.set(requestKey(request), response.clone());
            }),
            match: jest.fn(async (request) => {
                const response = store.get(requestKey(request));
                return response && response.clone();
            }),
            keys: jest.fn(async () => Array.from(store.keys()).map(url => new Request(url))),
            delete: jest.fn(async (request) => store.delete(requestKey(request)))
        };
    });

    return {
        stores,
        open,
        keys: jest.fn(async () => Array.from(stores.keys())),
        delete: jest.fn(async name => stores.delete(name)),
        match: jest.fn(async (request) => {
            const key = requestKey(request);
            for (const store of stores.values()) {
                const response = store.get(key);
                if (response) return response.clone();
            }
            return undefined;
        })
    };
}

describe('lineup service worker caching', () => {
    let listeners;
    let worker;

    beforeEach(() => {
        jest.resetModules();
        listeners = {};
        global.self = {
            addEventListener: jest.fn((name, handler) => { listeners[name] = handler; }),
            skipWaiting: jest.fn(),
            clients: { claim: jest.fn() },
            registration: { showNotification: jest.fn() }
        };
        global.clients = {
            matchAll: jest.fn(),
            openWindow: jest.fn()
        };
        global.caches = createCacheStorage();
        global.fetch = jest.fn();
        worker = require(serviceWorkerPath);
    });

    afterEach(() => {
        jest.useRealTimers();
        delete global.self;
        delete global.clients;
        delete global.caches;
        delete global.fetch;
    });

    test('caches successful lineup responses under the complete query URL', async () => {
        const request = new Request('https://example.test/api/lineup?date=2026-08-02&page=2');
        fetch.mockResolvedValue(new Response(JSON.stringify({ shows: [{ id: 1 }] }), {
            headers: { 'Content-Type': 'application/json' }
        }));

        const response = await worker.handleAPIRequest(request);
        const cache = caches.stores.get(worker.DYNAMIC_CACHE);

        expect(response.ok).toBe(true);
        expect(await response.json()).toEqual({ shows: [{ id: 1 }] });
        expect(cache.has(request.url)).toBe(true);
        expect(cache.size).toBe(1);
    });

    test('pre-caches exactly the versioned entry assets index.html loads', () => {
        const fs = require('fs');
        const indexSource = fs.readFileSync(path.resolve(__dirname, '../../public/index.html'), 'utf8');
        const scriptSource = fs.readFileSync(path.resolve(__dirname, '../../public/script.js'), 'utf8');
        const linked = [
            ...[...indexSource.matchAll(/(?:href|src)="([^"]+\?v=[^"]+)"/g)].map(match => `/${match[1]}`),
            ...[...scriptSource.matchAll(/from '\.\/(modules\/[^']+)'/g)].map(match => `/${match[1]}`)
        ];

        expect(linked).toEqual(expect.arrayContaining([
            '/styles/markdown.css?v=7.0.0',
            '/AutoComplete.js?v=7.0.0',
            '/script.js?v=7.0.0',
            '/manifest.json?v=7.0.0',
            '/modules/date-utils.mjs?v=7.0.0',
            '/modules/show-utils.mjs?v=7.0.0',
            '/modules/browser-services.mjs?v=7.0.0'
        ]));
        // Every versioned asset the page requests is precached under the same URL
        expect(worker.STATIC_FILES).toEqual(expect.arrayContaining(linked));
        // ...and every precached file exists on disk
        worker.STATIC_FILES
            .map(url => url.split('?')[0])
            .filter(file => file !== '/')
            .forEach(file => {
                expect(fs.existsSync(path.resolve(__dirname, '../../public', `.${file}`))).toBe(true);
            });
    });

    test('retires the old multi-file theme from the precache', () => {
        expect(worker.STATIC_FILES.filter(url => /style\.css|base\.css|rectilinear/.test(url))).toEqual([]);
    });

    test.each([
        'https://example.test/styles/markdown.css?v=7.0.0',
        'https://example.test/modules/show-utils.mjs?v=7.0.0',
        'https://example.test/lineup.json'
    ])('uses the cached modular asset when its network refresh fails: %s', async (url) => {
        const request = new Request(url);
        const cache = await caches.open(worker.STATIC_CACHE);
        await cache.put(request, new Response('cached asset'));
        fetch.mockRejectedValue(new TypeError('offline'));

        const response = await worker.handleStaticRequest(request);

        expect(await response.text()).toBe('cached asset');
        expect(fetch).toHaveBeenCalledWith(request, { cache: 'no-cache' });
    });

    test('uses only an exact query cache match and labels it stale', async () => {
        const first = new Request('https://example.test/api/lineup?location=macdougal');
        const other = new Request('https://example.test/api/lineup?location=underground');
        const cache = await caches.open(worker.DYNAMIC_CACHE);
        await cache.put(first, new Response(JSON.stringify({ shows: [{ id: 'mac' }] }), {
            headers: { 'Content-Type': 'application/json' }
        }));
        await cache.put('/lineup.json', new Response(JSON.stringify({
            shows: [
                { id: 'static-mac', date: '2026-08-02', venue: 'macdougal' },
                { id: 'static-ug', date: '2026-08-02', location: 'Village Underground' }
            ],
            lastUpdated: '2026-08-01T12:00:00.000Z'
        }), {
            headers: { 'Content-Type': 'application/json' }
        }));
        fetch.mockRejectedValue(new TypeError('offline'));

        const cachedResponse = await worker.handleAPIRequest(first);
        const otherResponse = await worker.handleAPIRequest(other);

        expect(await cachedResponse.json()).toEqual({ shows: [{ id: 'mac' }] });
        expect(cachedResponse.headers.get('X-Service-Worker-Source')).toBe('api-cache');
        expect(cachedResponse.headers.get('X-Data-Stale')).toBe('true');
        expect(await otherResponse.json()).toMatchObject({
            shows: [{ id: 'static-ug', date: '2026-08-02', location: 'Village Underground' }],
            totalShows: 1,
            filters: { date: null, location: 'underground' },
            offline: true,
            stale: true,
            source: 'static-fallback'
        });
        expect(otherResponse.headers.get('X-Service-Worker-Source')).toBe('static-fallback');
    });

    test('filters and paginates the canonical static fallback like the API', async () => {
        const cache = await caches.open(worker.DYNAMIC_CACHE);
        await cache.put('/lineup.json', new Response(JSON.stringify({
            shows: [
                { id: 1, date: '2026-08-02', cityCode: 'macdougal' },
                { id: 2, displayDate: '2026-08-02', venue: 'macdougal' },
                { id: 3, date: '2026-08-02', venue: 'macdougal' },
                { id: 4, date: '2026-08-03', venue: 'macdougal' },
                { id: 5, date: '2026-08-02', venue: 'underground' }
            ],
            lastUpdated: '2026-08-01T12:00:00.000Z'
        }), { headers: { 'Content-Type': 'application/json' } }));
        fetch.mockRejectedValue(new TypeError('offline'));
        const request = new Request(
            'https://example.test/api/lineup?date=2026-08-02&location=macdougal&page=2&limit=1'
        );

        const response = await worker.handleAPIRequest(request);
        const data = await response.json();

        expect(data.shows).toEqual([{ id: 2, displayDate: '2026-08-02', venue: 'macdougal' }]);
        expect(data.totalShows).toBe(3);
        expect(data.filters).toEqual({ date: '2026-08-02', location: 'macdougal' });
        expect(data.pagination).toEqual({
            page: 2,
            limit: 1,
            totalPages: 3,
            hasNextPage: true,
            hasPrevPage: true
        });
        expect(data).toMatchObject({ offline: true, stale: true, source: 'static-fallback' });
    });

    test('returns a clear 503 when no offline lineup source exists', async () => {
        fetch.mockRejectedValue(new TypeError('offline'));

        const response = await worker.handleAPIRequest(new Request('https://example.test/api/lineup'));

        expect(response.status).toBe(503);
        expect(response.headers.get('X-Data-Stale')).toBe('true');
        expect(await response.json()).toMatchObject({
            offline: true,
            stale: true,
            source: 'none',
            shows: []
        });
    });

    test('uses cached lineup data during a server-side API outage', async () => {
        const request = new Request('https://example.test/api/lineup?date=2026-08-02');
        const cache = await caches.open(worker.DYNAMIC_CACHE);
        await cache.put(request, new Response(JSON.stringify({ shows: [{ id: 'cached' }] }), {
            headers: { 'Content-Type': 'application/json' }
        }));
        fetch.mockResolvedValue(new Response(JSON.stringify({ error: 'unavailable' }), { status: 503 }));

        const response = await worker.handleAPIRequest(request);

        expect(response.status).toBe(200);
        expect(response.headers.get('X-Service-Worker-Source')).toBe('api-cache');
        expect(await response.json()).toEqual({ shows: [{ id: 'cached' }] });
    });

    test('aborts a network request after its finite timeout', async () => {
        jest.useFakeTimers();
        fetch.mockImplementation((_request, options) => new Promise((resolve, reject) => {
            options.signal.addEventListener('abort', () => reject(new Error('aborted')));
        }));

        const pending = worker.fetchWithTimeout(new Request('https://example.test/api/lineup'), 25);
        jest.advanceTimersByTime(25);

        await expect(pending).rejects.toThrow('aborted');
        expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
    });

    test('leaves non-GET and non-lineup API traffic entirely outside the service worker', () => {
        const postEvent = {
            request: new Request('https://example.test/api/lineup', { method: 'POST' }),
            respondWith: jest.fn(),
            waitUntil: jest.fn()
        };
        const analyticsEvent = {
            request: new Request('https://example.test/api/analytics'),
            respondWith: jest.fn(),
            waitUntil: jest.fn()
        };

        listeners.fetch(postEvent);
        listeners.fetch(analyticsEvent);

        expect(postEvent.respondWith).not.toHaveBeenCalled();
        expect(postEvent.waitUntil).not.toHaveBeenCalled();
        expect(analyticsEvent.respondWith).not.toHaveBeenCalled();
        expect(analyticsEvent.waitUntil).not.toHaveBeenCalled();
        expect(fetch).not.toHaveBeenCalled();
    });

    test.each([
        'https://example.test/admin',
        'https://example.test/admin/session',
        'https://example.test/admin.html',
        'https://example.test/api/db-stats'
    ])('never intercepts or caches a protected GET: %s', (url) => {
        const event = {
            request: new Request(url),
            respondWith: jest.fn(),
            waitUntil: jest.fn()
        };

        listeners.fetch(event);

        expect(event.respondWith).not.toHaveBeenCalled();
        expect(event.waitUntil).not.toHaveBeenCalled();
        expect(fetch).not.toHaveBeenCalled();
    });
});
