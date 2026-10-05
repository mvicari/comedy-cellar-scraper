/**
 * API Integration Tests
 * Tests the Express API endpoints with real service calls (mocked where appropriate)
 */

const request = require('supertest');
const express = require('express');
const ORIGINAL_ADMIN_API_KEY = process.env.ADMIN_API_KEY;

// Mock the lineup service
const mockLineupService = {
    getLineup: jest.fn(),
    getLocations: jest.fn(),
    getStats: jest.fn(),
    refreshLineup: jest.fn(),
    state: { lastUpdated: new Date().toISOString() }
};

// Mock logger before requiring routes
jest.mock('../../utils/logger', () => ({
    child: () => ({
        info: jest.fn(),
        error: jest.fn(),
        debug: jest.fn(),
        warn: jest.fn()
    })
}));

jest.mock('../../lib/cellarHttp', () => ({
    getCooldown: jest.fn(() => ({ active: false, until: null, level: 0, reason: null }))
}));

// Create test app
const createTestApp = (preRouterMiddleware) => {
    const app = express();
    app.use(express.json());
    if (preRouterMiddleware) app.use(preRouterMiddleware);

    // Import routes
    const apiRoutes = require('../../routes/api');
    apiRoutes.initializeLineupService(mockLineupService);
    app.use('/api', apiRoutes.router);

    return app;
};

describe('API Integration Tests', () => {
    let app;

    beforeEach(() => {
        jest.clearAllMocks();
        process.env.ADMIN_API_KEY = 'refresh-admin-secret';
        app = createTestApp();
    });

    afterAll(() => {
        if (ORIGINAL_ADMIN_API_KEY === undefined) delete process.env.ADMIN_API_KEY;
        else process.env.ADMIN_API_KEY = ORIGINAL_ADMIN_API_KEY;
    });

    describe('GET /api/lineup', () => {
        test('should return lineup data with default filters', async () => {
            const mockData = {
                shows: [
                    { id: '1', date: '2024-01-15', time: '8:00 pm', venue: 'macdougal' }
                ],
                totalShows: 1,
                lastUpdated: new Date().toISOString()
            };

            mockLineupService.getLineup.mockResolvedValue(mockData);

            const response = await request(app)
                .get('/api/lineup')
                .expect(200);

            expect(response.body).toHaveProperty('shows');
            expect(response.body).toHaveProperty('totalShows');
            expect(response.body).toHaveProperty('lastUpdated');
            expect(response.body.shows).toHaveLength(1);
            expect(mockLineupService.getLineup).toHaveBeenCalledWith({});
        });

        test('should filter by date parameter', async () => {
            const mockData = {
                shows: [],
                totalShows: 0,
                lastUpdated: new Date().toISOString()
            };

            mockLineupService.getLineup.mockResolvedValue(mockData);

            await request(app)
                .get('/api/lineup?date=2024-01-15')
                .expect(200);

            expect(mockLineupService.getLineup).toHaveBeenCalledWith({ date: '2024-01-15', location: undefined });
        });

        test('should filter by location parameter', async () => {
            const mockData = {
                shows: [],
                totalShows: 0,
                lastUpdated: new Date().toISOString()
            };

            mockLineupService.getLineup.mockResolvedValue(mockData);

            await request(app)
                .get('/api/lineup?location=macdougal')
                .expect(200);

            expect(mockLineupService.getLineup).toHaveBeenCalledWith({ date: undefined, location: 'macdougal' });
        });

        test('should return 503 when lineup service unavailable', async () => {
            mockLineupService.getLineup.mockResolvedValue(null);

            const response = await request(app)
                .get('/api/lineup')
                .expect(503);

            expect(response.body).toHaveProperty('error');
            expect(response.body.error).toContain('not available');
        });

        test('should return 400 for invalid date format', async () => {
            const response = await request(app)
                .get('/api/lineup?date=invalid-date')
                .expect(400);

            expect(response.body).toHaveProperty('error');
        });
    });

    describe('GET /api/locations', () => {
        test('should return available locations', async () => {
            const mockLocations = {
                macdougal: 'Comedy Cellar (MacDougal St)',
                fatblackpussycat: 'Fat Black Pussycat',
                villageunderground: 'Village Underground'
            };

            mockLineupService.getLocations.mockReturnValue(mockLocations);

            const response = await request(app)
                .get('/api/locations')
                .expect(200);

            expect(response.body).toEqual(mockLocations);
        });

        test('should return 503 when lineup service unavailable', async () => {
            // Temporarily null out the service
            const apiRoutes = require('../../routes/api');
            apiRoutes.initializeLineupService(null);

            const response = await request(app)
                .get('/api/locations')
                .expect(503);

            expect(response.body).toHaveProperty('error');

            // Restore the service
            apiRoutes.initializeLineupService(mockLineupService);
        });
    });

    describe('GET /api/stats', () => {
        test('should return service statistics', async () => {
            const mockStats = {
                totalShows: 150,
                lastUpdated: new Date().toISOString(),
                pricingStats: {
                    totalTrackedPrices: 100,
                    inconsistenciesCount: 0
                }
            };

            mockLineupService.getStats.mockReturnValue(mockStats);

            const response = await request(app)
                .get('/api/stats')
                .expect(200);

            expect(response.body).toEqual(mockStats);
        });
    });

    describe('POST /api/refresh', () => {
        test('rejects an unauthenticated refresh', async () => {
            await request(app)
                .post('/api/refresh')
                .expect(401);

            expect(mockLineupService.refreshLineup).not.toHaveBeenCalled();
        });

        test('answers 503 with the cooldown end while the Cellar is blocking us', async () => {
            const cellarHttp = require('../../lib/cellarHttp');
            cellarHttp.getCooldown.mockReturnValueOnce({
                active: true, until: '2099-01-01T00:00:00.000Z', level: 1, reason: 'HTTP 429'
            });

            const response = await request(app)
                .post('/api/refresh')
                .set('X-Admin-API-Key', 'refresh-admin-secret')
                .expect(503);

            expect(response.body).toHaveProperty('until', '2099-01-01T00:00:00.000Z');
            expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
            expect(mockLineupService.refreshLineup).not.toHaveBeenCalled();
        });

        test('allows API-key automation without a CSRF token', async () => {
            mockLineupService.refreshLineup.mockResolvedValue(undefined);

            const response = await request(app)
                .post('/api/refresh')
                .set('X-Admin-API-Key', 'refresh-admin-secret')
                .expect(200);

            expect(response.body).toHaveProperty('success', true);
            expect(mockLineupService.refreshLineup).toHaveBeenCalled();
        });

        test('rejects a cookie session without its CSRF token', async () => {
            app = createTestApp((req, _res, next) => {
                req.session = { adminAuthenticated: true, csrfToken: 'csrf-secret' };
                next();
            });

            await request(app)
                .post('/api/refresh')
                .expect(403);

            expect(mockLineupService.refreshLineup).not.toHaveBeenCalled();
        });

        test('allows a cookie session with its CSRF token', async () => {
            app = createTestApp((req, _res, next) => {
                req.session = { adminAuthenticated: true, csrfToken: 'csrf-secret' };
                next();
            });
            mockLineupService.refreshLineup.mockResolvedValue(undefined);

            await request(app)
                .post('/api/refresh')
                .set('X-CSRF-Token', 'csrf-secret')
                .expect(200);

            expect(mockLineupService.refreshLineup).toHaveBeenCalledTimes(1);
        });

        test('should handle refresh errors', async () => {
            mockLineupService.refreshLineup.mockRejectedValue(new Error('Refresh failed'));

            const response = await request(app)
                .post('/api/refresh')
                .set('X-Admin-API-Key', 'refresh-admin-secret')
                .expect(500);

            expect(response.body).toHaveProperty('error');
        });
    });

    describe('GET /api/health', () => {
        test('should return health status', async () => {
            const response = await request(app)
                .get('/api/health')
                .expect(200);

            expect(response.body).toHaveProperty('status', 'healthy');
            expect(response.body).toHaveProperty('timestamp');
            expect(response.body).toHaveProperty('uptime');
        });
    });

    describe('ETag Support', () => {
        test('should return 304 for unchanged content', async () => {
            const mockData = {
                shows: [{ id: '1', date: '2024-01-15', time: '8:00 pm' }],
                totalShows: 1,
                lastUpdated: new Date().toISOString()
            };

            mockLineupService.getLineup.mockResolvedValue(mockData);

            // First request to get ETag
            const firstResponse = await request(app)
                .get('/api/lineup')
                .expect(200);

            const etag = firstResponse.headers.etag;
            expect(etag).toBeDefined();

            // Second request with If-None-Match should return 304
            await request(app)
                .get('/api/lineup')
                .set('If-None-Match', etag)
                .expect(304);
        });

        test('ETag changes as soon as the data version changes', async () => {
            mockLineupService.getLineup.mockResolvedValue({
                shows: [{ id: '1', date: '2024-01-15' }], lastUpdated: '2024-01-15T10:00:00.000Z'
            });
            const first = await request(app).get('/api/lineup').expect(200);

            mockLineupService.getLineup.mockResolvedValue({
                shows: [{ id: '1', date: '2024-01-15' }], lastUpdated: '2024-01-15T10:05:00.000Z'
            });
            const second = await request(app)
                .get('/api/lineup')
                .set('If-None-Match', first.headers.etag)
                .expect(200);
            expect(second.headers.etag).not.toBe(first.headers.etag);
        });
    });

    describe('error and health responses', () => {
        test('health does not expose process memory', async () => {
            const response = await request(app).get('/api/health').expect(200);
            expect(response.body).not.toHaveProperty('memory');
        });

        test('stats/locations failures do not leak internal messages', async () => {
            mockLineupService.getStats.mockImplementation(() => { throw new Error('secret path /etc/x'); });
            mockLineupService.getLocations.mockImplementation(() => { throw new Error('secret path /etc/y'); });
            for (const url of ['/api/stats', '/api/locations']) {
                const response = await request(app).get(url).expect(500);
                expect(JSON.stringify(response.body)).not.toContain('secret');
            }
        });

        test('refresh failures return a generic message', async () => {
            mockLineupService.refreshLineup.mockRejectedValue(new Error('scrape exploded'));
            const response = await request(app)
                .post('/api/refresh')
                .set('X-Admin-API-Key', 'refresh-admin-secret')
                .expect(500);
            expect(response.body).toEqual({ error: 'Failed to refresh data' });
        });
    });
});
