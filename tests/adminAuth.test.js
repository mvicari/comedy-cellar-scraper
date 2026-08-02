const express = require('express');
const request = require('supertest');

const mockLogger = {
    info: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
    warn: jest.fn()
};

jest.mock('../utils/logger', () => ({
    child: () => mockLogger
}));

jest.mock('../db/config', () => ({
    dbUtils: {
        getInfo: jest.fn(() => ({}))
    }
}));

const { apiKeysMatch } = require('../middleware/apiKeyAuth');
const adminRoutes = require('../routes/admin');
const analyticsRoutes = require('../routes/analytics');

const ORIGINAL_ADMIN_API_KEY = process.env.ADMIN_API_KEY;
const ORIGINAL_ANALYTICS_API_KEY = process.env.ANALYTICS_API_KEY;
const cacheService = {
    getStats: jest.fn(() => ({ entries: 2 }))
};

function createApp() {
    const app = express();
    adminRoutes.initializeAdminRoutes({
        cacheService,
        databaseService: null,
        lineupService: null
    });
    app.use('/api', adminRoutes.router);
    return app;
}

function createAnalyticsApp() {
    const analyticsStore = {
        store: jest.fn(async () => ({ success: true }))
    };
    const app = express();
    app.use(express.json());
    analyticsRoutes.initializeAnalyticsRoutes(analyticsStore);
    app.use('/api/analytics', analyticsRoutes.router);
    return app;
}

afterAll(() => {
    if (ORIGINAL_ADMIN_API_KEY === undefined) {
        delete process.env.ADMIN_API_KEY;
    } else {
        process.env.ADMIN_API_KEY = ORIGINAL_ADMIN_API_KEY;
    }

    if (ORIGINAL_ANALYTICS_API_KEY === undefined) {
        delete process.env.ANALYTICS_API_KEY;
    } else {
        process.env.ANALYTICS_API_KEY = ORIGINAL_ANALYTICS_API_KEY;
    }
});

describe('admin API key authentication', () => {
    let app;

    beforeAll(() => {
        app = createApp();
    });

    beforeEach(() => {
        jest.clearAllMocks();
        process.env.ADMIN_API_KEY = 'correct-secret-value';
    });

    test('uses a timing-safe digest comparison', () => {
        expect(apiKeysMatch('correct-secret-value', 'correct-secret-value')).toBe(true);
        expect(apiKeysMatch('short', 'a-much-longer-secret')).toBe(false);
        expect(apiKeysMatch(undefined, 'correct-secret-value')).toBe(false);
    });

    test('authorizes a valid X-Admin-API-Key header', async () => {
        const response = await request(app)
            .get('/api/cache-stats')
            .set('X-Admin-API-Key', 'correct-secret-value')
            .expect(200);

        expect(response.body).toEqual({ entries: 2 });
    });

    test('does not accept an API key in the query string', async () => {
        const response = await request(app)
            .get('/api/cache-stats?apiKey=correct-secret-value')
            .expect(401);

        expect(response.body.message).toContain('X-Admin-API-Key header');
    });

    test('rejects an invalid header without logging any credential material', async () => {
        const submittedSecret = 'wrong-secret-value';

        await request(app)
            .get('/api/cache-stats')
            .set('X-Admin-API-Key', submittedSecret)
            .expect(401);

        expect(mockLogger.warn).toHaveBeenCalledWith('Unauthorized admin access attempt');
        expect(JSON.stringify(mockLogger.warn.mock.calls)).not.toContain(submittedSecret);
        expect(JSON.stringify(mockLogger.warn.mock.calls)).not.toContain(submittedSecret.substring(0, 4));
    });

    test('fails closed when ADMIN_API_KEY is not configured', async () => {
        delete process.env.ADMIN_API_KEY;

        const response = await request(app)
            .get('/api/cache-stats')
            .set('X-Admin-API-Key', 'any-value')
            .expect(500);

        expect(response.body.error).toBe('Server configuration error');
    });
});

describe('analytics API key authentication', () => {
    let app;

    beforeAll(() => {
        app = createAnalyticsApp();
    });

    beforeEach(() => {
        jest.clearAllMocks();
        process.env.ADMIN_API_KEY = 'correct-secret-value';
        delete process.env.ANALYTICS_API_KEY;
    });

    test('does not accept an API key in the query string', async () => {
        await request(app)
            .post('/api/analytics?apiKey=correct-secret-value')
            .send({ sessionId: 'session-1', events: [] })
            .expect(401);
    });

    test('accepts the configured key only through X-Admin-API-Key', async () => {
        await request(app)
            .post('/api/analytics')
            .set('X-Admin-API-Key', 'correct-secret-value')
            .send({ sessionId: 'session-1', events: [] })
            .expect(200);
    });
});
