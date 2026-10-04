/**
 * HTTP-surface tests for server.js: static caching headers, rate-limiter mounting,
 * body limits and the final error handler. Heavy services are mocked so nothing scrapes.
 */
const request = require('supertest');

jest.mock('../utils/logger', () => ({
    child: () => ({ info: jest.fn(), error: jest.fn(), debug: jest.fn(), warn: jest.fn() }),
    runWithCorrelationId: (fn) => fn(),
    debug: jest.fn()
}));
// express-session is only needed when SESSION_SECRETS is set; keep the test independent of it.
jest.mock('express-session', () => {
    const session = () => (req, res, next) => next();
    session.Store = class {};
    return session;
}, { virtual: true });
jest.mock('../db/config', () => ({
    initializeDatabase: jest.fn().mockResolvedValue(false),
    closeDatabase: jest.fn(),
    sqlite: undefined,
    db: {},
    dbUtils: { getInfo: jest.fn() }
}));
jest.mock('../lib/AnalyticsStore', () => jest.fn().mockImplementation(() => ({
    store: jest.fn().mockResolvedValue({ success: true }),
    cleanup: jest.fn()
})));
jest.mock('../services/LineupService', () => jest.fn().mockImplementation(() => ({
    getLineup: jest.fn().mockResolvedValue({ shows: [], lastUpdated: '2026-01-01T00:00:00.000Z' }),
    getLocations: jest.fn().mockReturnValue([]),
    getStats: jest.fn().mockReturnValue({}),
    state: {}
})));
jest.mock('../services/SchedulerService', () => jest.fn().mockImplementation(() => ({
    start: jest.fn(),
    stop: jest.fn(),
    triggerManualRefresh: jest.fn().mockResolvedValue()
})));
jest.mock('../services/PushService', () => jest.fn().mockImplementation(() => ({ enabled: false })));
jest.mock('../services/DatabaseService', () => {
    const service = { getStats: jest.fn().mockResolvedValue({}) };
    const ctor = jest.fn(() => service);
    ctor.getInstance = () => service;
    return ctor;
});

let server;

beforeAll(() => {
    process.env.PORT = String(40000 + Math.floor(Math.random() * 20000));
    process.env.RATE_LIMIT_MAX_REQUESTS = '10';
    process.env.ADMIN_API_KEY = 'server-test-key';
    server = require('../server');
});

afterAll((done) => {
    server.close(done);
});

describe('CORS', () => {
    test('the page\'s own module scripts load on a host that is not in the allowlist', async () => {
        const res = await request(server)
            .get('/script.js?v=7.0.0')
            .set('Host', 'alt.example.test')
            .set('Origin', 'http://alt.example.test');
        expect(res.status).toBe(200);
    });

    test('a foreign origin is still rejected', async () => {
        const res = await request(server)
            .get('/api/health')
            .set('Origin', 'https://evil.example.test');
        expect(res.status).toBe(403);
    });
});

describe('static asset caching', () => {
    test('unversioned scripts and styles must revalidate, never immutable', async () => {
        for (const url of ['/AutoComplete.js', '/styles/markdown.css']) {
            const res = await request(server).get(url);
            expect(res.status).toBe(200);
            expect(res.headers['cache-control']).toBe('no-cache');
        }
    });

    test('?v= versioned assets are immutable', async () => {
        const res = await request(server).get('/styles/markdown.css?v=7.0.0');
        expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    });

    test('service worker is never cached', async () => {
        const res = await request(server).get('/sw.js');
        expect(res.headers['cache-control']).toMatch(/no-store/);
    });
});

describe('rate limiting and errors', () => {
    test('general limiter counts each request once', async () => {
        // limit is 10 per window; a double-counting mount chain would 429 at request 6
        const statuses = [];
        for (let i = 0; i < 10; i++) {
            statuses.push((await request(server).get('/api/locations')).status);
        }
        expect(statuses.every(status => status === 200)).toBe(true);
        expect((await request(server).get('/api/locations')).status).toBe(429);
    });

    test('malformed JSON and oversized bodies get terse JSON errors, not stack traces', async () => {
        const bad = await request(server).post('/admin/login').set('Content-Type', 'application/json').send('{nope');
        expect(bad.status).toBe(400);
        expect(bad.body).toEqual({ error: 'Bad request' });

        const big = await request(server).post('/admin/login')
            .set('Content-Type', 'application/json')
            .send(JSON.stringify({ pad: 'x'.repeat(20 * 1024) }));
        expect(big.status).toBe(413);
        expect(big.body).toEqual({ error: 'Payload too large' });
    });
});
