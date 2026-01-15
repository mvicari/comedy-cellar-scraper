const express = require('express');
const router = express.Router();
const logger = require('../utils/logger').child('AnalyticsRoutes');

let analyticsStore = null;

/**
 * Authentication middleware for analytics routes
 * Checks for X-Admin-API-Key header or ?apiKey query parameter
 */
const authenticateAnalytics = (req, res, next) => {
    const apiKey = req.headers['x-admin-api-key'] || req.query.apiKey;
    const expectedKey = process.env.ANALYTICS_API_KEY || process.env.ADMIN_API_KEY;

    // If no key is configured, deny access (fail-closed)
    if (!expectedKey) {
        logger.error('ANALYTICS_API_KEY or ADMIN_API_KEY not configured - denying access to analytics routes');
        return res.status(500).json({
            error: 'Server configuration error',
            message: 'Analytics access not configured: API key is not set'
        });
    }

    // Check if key matches
    if (!apiKey || apiKey !== expectedKey) {
        logger.warn(`Unauthorized analytics access attempt with key: ${apiKey ? apiKey.substring(0, 4) + '...' : 'none'}`);
        return res.status(401).json({
            error: 'Unauthorized',
            message: 'Invalid or missing API key'
        });
    }

    logger.debug('Analytics request authorized');
    next();
};

function initializeAnalyticsRoutes(store) {
    analyticsStore = store;

    // Apply authentication middleware to all analytics routes
    router.use(authenticateAnalytics);
}

router.post('/', async (req, res) => {
    try {
        if (!analyticsStore) {
            return res.status(503).json({ error: 'Analytics store not initialized' });
        }
        const { sessionId, events } = req.body;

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

        const options = {
            limit: parseInt(limit),
            event,
            sessionId,
            startTime: startTime ? parseInt(startTime) : undefined,
            endTime: endTime ? parseInt(endTime) : undefined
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
