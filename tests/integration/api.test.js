/**
 * API Integration Tests
 * Tests the Express API endpoints with real service calls (mocked where appropriate)
 */

const request = require('supertest');
const express = require('express');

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

// Create test app
const createTestApp = () => {
    const app = express();
    app.use(express.json());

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
        app = createTestApp();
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
        const ADMIN_KEY = 'test-admin-key';
        let previousKey;

        beforeEach(() => {
            previousKey = process.env.ADMIN_API_KEY;
            process.env.ADMIN_API_KEY = ADMIN_KEY;
        });

        afterEach(() => {
            if (previousKey === undefined) {
                delete process.env.ADMIN_API_KEY;
            } else {
                process.env.ADMIN_API_KEY = previousKey;
            }
        });

        test('should trigger data refresh when authenticated', async () => {
            mockLineupService.refreshLineup.mockResolvedValue(undefined);

            const response = await request(app)
                .post('/api/refresh')
                .set('X-Admin-API-Key', ADMIN_KEY)
                .expect(200);

            expect(response.body).toHaveProperty('success', true);
            expect(mockLineupService.refreshLineup).toHaveBeenCalled();
        });

        test('should reject unauthenticated refresh attempts', async () => {
            mockLineupService.refreshLineup.mockResolvedValue(undefined);

            const response = await request(app)
                .post('/api/refresh')
                .expect(401);

            expect(response.body).toHaveProperty('error', 'Unauthorized');
            expect(mockLineupService.refreshLineup).not.toHaveBeenCalled();
        });

        test('should reject an incorrect admin key', async () => {
            mockLineupService.refreshLineup.mockResolvedValue(undefined);

            await request(app)
                .post('/api/refresh')
                .set('X-Admin-API-Key', 'wrong-key-entirely')
                .expect(401);

            expect(mockLineupService.refreshLineup).not.toHaveBeenCalled();
        });

        test('should fail closed when ADMIN_API_KEY is not configured', async () => {
            delete process.env.ADMIN_API_KEY;
            mockLineupService.refreshLineup.mockResolvedValue(undefined);

            await request(app)
                .post('/api/refresh')
                .set('X-Admin-API-Key', ADMIN_KEY)
                .expect(500);

            expect(mockLineupService.refreshLineup).not.toHaveBeenCalled();
        });

        test('should handle refresh errors', async () => {
            mockLineupService.refreshLineup.mockRejectedValue(new Error('Refresh failed'));

            const response = await request(app)
                .post('/api/refresh')
                .set('X-Admin-API-Key', ADMIN_KEY)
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
    });
});
