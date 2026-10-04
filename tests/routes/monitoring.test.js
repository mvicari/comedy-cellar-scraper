const express = require('express');
const request = require('supertest');

jest.mock('../../utils/logger', () => ({
    child: () => ({
        info: jest.fn(),
        error: jest.fn(),
        debug: jest.fn(),
        warn: jest.fn()
    })
}));

const ORIGINAL_ADMIN_API_KEY = process.env.ADMIN_API_KEY;

function loadRoutes(service, preRouterMiddleware) {
    jest.resetModules();
    const routes = require('../../routes/monitoring');
    if (service !== undefined) routes.initializeMonitoringRoutes(service);
    const app = express();
    if (preRouterMiddleware) app.use(preRouterMiddleware);
    app.use(routes.router);
    return app;
}

function authenticatedGet(app, path) {
    return request(app).get(path).set('X-Admin-API-Key', 'monitoring-admin-secret');
}

describe('monitoring routes', () => {
    beforeEach(() => {
        process.env.ADMIN_API_KEY = 'monitoring-admin-secret';
    });

    afterAll(() => {
        if (ORIGINAL_ADMIN_API_KEY === undefined) delete process.env.ADMIN_API_KEY;
        else process.env.ADMIN_API_KEY = ORIGINAL_ADMIN_API_KEY;
    });

    test.each([
        ['healthy', 200],
        ['degraded', 207],
        ['unhealthy', 503]
    ])('maps %s health to HTTP %i', async (status, expectedStatus) => {
        const service = { getHealthCheck: jest.fn().mockResolvedValue({ status }) };
        const response = await request(loadRoutes(service)).get('/health');
        expect(response.status).toBe(expectedStatus);
        expect(response.body).toEqual({ status });
    });

    test('anonymous health hides DB stats and heap details; admins get the full report', async () => {
        const full = {
            status: 'healthy',
            timestamp: 't',
            uptime: 5,
            checks: { database: { stats: { shows: 1 } }, memory: { heapUsed: 10 } }
        };
        const service = { getHealthCheck: jest.fn().mockResolvedValue(full) };
        const app = loadRoutes(service);

        const anonymous = await request(app).get('/health');
        expect(anonymous.body).toEqual({ status: 'healthy', timestamp: 't', uptime: 5 });

        const admin = await authenticatedGet(app, '/health');
        expect(admin.body).toEqual(full);
    });

    test('returns a safe health error when the check rejects', async () => {
        const service = { getHealthCheck: jest.fn().mockRejectedValue(new Error('database unavailable')) };
        const response = await request(loadRoutes(service)).get('/health');
        expect(response.status).toBe(503);
        expect(response.body).toMatchObject({ status: 'unhealthy' });
        expect(JSON.stringify(response.body)).not.toContain('database unavailable');
        expect(response.body.timestamp).toEqual(expect.any(String));
    });

    test.each([
        ['/health', false, { status: 'unhealthy', error: 'Monitoring service not initialized' }],
        ['/metrics', true, { error: 'Monitoring service not initialized' }],
        ['/performance', true, { error: 'Monitoring service not initialized' }]
    ])('fails closed before initialization for %s', async (path, requiresAuth, body) => {
        const app = loadRoutes();
        const response = requiresAuth ? await authenticatedGet(app, path) : await request(app).get(path);
        expect(response.status).toBe(503);
        expect(response.body).toEqual(body);
    });

    test.each(['/metrics', '/performance'])('rejects unauthenticated access to %s', async (path) => {
        const service = {
            getMetrics: jest.fn(() => ({ requests: 12 })),
            getPerformanceStats: jest.fn(() => ({ slowQueries: [] }))
        };

        await request(loadRoutes(service)).get(path).expect(401);
        expect(service.getMetrics).not.toHaveBeenCalled();
        expect(service.getPerformanceStats).not.toHaveBeenCalled();
    });

    test('returns metrics and performance snapshots', async () => {
        const service = {
            getMetrics: jest.fn(() => ({ requests: 12 })),
            getPerformanceStats: jest.fn(() => ({ slowQueries: [] }))
        };
        const app = loadRoutes(service);
        const metrics = await authenticatedGet(app, '/metrics');
        const performance = await authenticatedGet(app, '/performance');
        expect(metrics.body).toEqual({ requests: 12 });
        expect(performance.body).toEqual({ slowQueries: [] });
        expect(metrics.headers['cache-control']).toBe('no-store');
        expect(performance.headers['cache-control']).toBe('no-store');
    });

    test('accepts a valid browser admin session for monitoring data', async () => {
        const service = {
            getMetrics: jest.fn(() => ({ requests: 12 })),
            getPerformanceStats: jest.fn(() => ({ slowQueries: [] }))
        };
        const app = loadRoutes(service, (req, _res, next) => {
            req.session = { adminAuthenticated: true };
            next();
        });

        expect((await request(app).get('/metrics')).body).toEqual({ requests: 12 });
        expect((await request(app).get('/performance')).body).toEqual({ slowQueries: [] });
    });

    test.each([
        ['getMetrics', '/metrics', 'Failed to retrieve metrics'],
        ['getPerformanceStats', '/performance', 'Failed to retrieve performance statistics']
    ])('contains %s failures', async (method, path, error) => {
        const service = { [method]: jest.fn(() => { throw new Error('internal'); }) };
        const response = await authenticatedGet(loadRoutes(service), path);
        expect(response.status).toBe(500);
        expect(response.body).toEqual({ error });
    });
});
