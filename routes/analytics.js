const express = require('express');
const router = express.Router();
const logger = require('../utils/logger').child('AnalyticsRoutes');
const { createApiKeyAuth } = require('../middleware/apiKeyAuth');

const MAX_EVENTS_PER_BATCH = 100;

let analyticsStore = null;

/**
 * Authentication middleware for analytics routes
 * Checks for the X-Admin-API-Key header.
 */
const authenticateAnalytics = createApiKeyAuth({
    getExpectedKey: () => process.env.ANALYTICS_API_KEY || process.env.ADMIN_API_KEY,
    logger,
    scope: 'Analytics',
    notConfiguredMessage: 'Analytics access not configured: API key is not set',
    invalidMessage: 'Invalid or missing X-Admin-API-Key header'
});

router.use(authenticateAnalytics);

function initializeAnalyticsRoutes(store) {
    analyticsStore = store;
}

router.post('/', async (req, res) => {
    try {
        if (!analyticsStore) {
            return res.status(503).json({ error: 'Analytics store not initialized' });
        }
        const { sessionId, events } = req.body || {};
        if (typeof sessionId !== 'string' || !sessionId || sessionId.length > 100 ||
            !Array.isArray(events) || events.length > MAX_EVENTS_PER_BATCH ||
            !events.every(e => e && typeof e === 'object' && !Array.isArray(e))) {
            return res.status(400).json({ error: 'Invalid analytics payload' });
        }

        await analyticsStore.store(sessionId, events);

        logger.debug(`Received ${events.length} analytics events from ${sessionId}`);

        res.json({ success: true, received: events.length });
    } catch (error) {
        logger.error('Error in /api/analytics:', error);
        res.status(500).json({ error: 'Failed to store analytics' });
    }
});

router.get('/', async (req, res) => {
    try {
        if (!analyticsStore) {
            return res.status(503).json({ error: 'Analytics store not initialized' });
        }
        const { limit = 100, event, sessionId, startTime, endTime } = req.query;

        const parsedLimit = parseInt(limit, 10);
        const options = {
            limit: Number.isFinite(parsedLimit) ? Math.min(Math.max(parsedLimit, 1), 1000) : 100,
            event,
            sessionId,
            startTime: startTime ? parseInt(startTime, 10) : undefined,
            endTime: endTime ? parseInt(endTime, 10) : undefined
        };

        const results = await analyticsStore.query(options);
        const stats = await analyticsStore.getStats();

        logger.debug(`Analytics query returned ${results.length} results`);

        res.json({
            data: results,
            stats,
            queryOptions: options
        });
    } catch (error) {
        logger.error('Error in /api/analytics GET:', error);
        res.status(500).json({ error: 'Failed to retrieve analytics' });
    }
});

module.exports = { router, initializeAnalyticsRoutes };
