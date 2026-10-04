const express = require('express');
const request = require('supertest');

jest.mock('../../utils/logger', () => ({
    child: () => ({ info: jest.fn(), error: jest.fn(), debug: jest.fn(), warn: jest.fn() })
}));

const KEY = 'analytics-test-key';

function loadApp(store) {
    jest.resetModules();
    process.env.ADMIN_API_KEY = KEY;
    delete process.env.ANALYTICS_API_KEY;
    const routes = require('../../routes/analytics');
    routes.initializeAnalyticsRoutes(store);
    const app = express();
    app.use(express.json());
    app.use('/api/analytics', routes.router);
    return app;
}

describe('analytics routes', () => {
    const post = (app, body) => request(app).post('/api/analytics').set('X-Admin-API-Key', KEY).send(body);

    test('requires the admin key', async () => {
        const response = await request(loadApp({})).post('/api/analytics').send({});
        expect(response.status).toBe(401);
    });

    test('rejects malformed payloads with 400 instead of a 500', async () => {
        const store = { store: jest.fn() };
        const app = loadApp(store);
        const bad = [
            {},
            { sessionId: 'a' },
            { sessionId: 'a', events: 'nope' },
            { sessionId: 'a', events: [1] },
            { sessionId: 'a'.repeat(101), events: [] },
            { sessionId: 'a', events: new Array(101).fill({ event: 'x' }) }
        ];
        for (const body of bad) {
            expect((await post(app, body)).status).toBe(400);
        }
        expect(store.store).not.toHaveBeenCalled();
    });

    test('stores a valid batch', async () => {
        const store = { store: jest.fn().mockResolvedValue({ success: true }) };
        const response = await post(loadApp(store), { sessionId: 's1', events: [{ event: 'view' }] });
        expect(response.status).toBe(200);
        expect(response.body).toEqual({ success: true, received: 1 });
    });

    test('clamps the query limit', async () => {
        const store = { query: jest.fn().mockResolvedValue([]), getStats: jest.fn().mockResolvedValue({}) };
        const app = loadApp(store);
        for (const [input, expected] of [['999999', 1000], ['abc', 100], ['0', 1]]) {
            await request(app).get(`/api/analytics?limit=${input}`).set('X-Admin-API-Key', KEY).expect(200);
            expect(store.query).toHaveBeenLastCalledWith(expect.objectContaining({ limit: expected }));
        }
    });
});
