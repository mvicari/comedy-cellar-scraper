/**
 * Admin Routes
 * Handles administrative endpoints for database and cache management
 * @module routes
 */
const express = require('express');
const router = express.Router();
const logger = require('../utils/logger').child('AdminRoutes');
const { dbUtils } = require('../db/config');

// Store references to services
let cacheService = null;
let databaseService = null;
let lineupService = null;

/**
 * Authentication middleware for admin routes
 * Checks for X-Admin-API-Key header or ?apiKey query parameter
 */
const authenticateAdmin = (req, res, next) => {
    const apiKey = req.headers['x-admin-api-key'] || req.query.apiKey;
    const expectedKey = process.env.ADMIN_API_KEY;

    // If no key is configured in environment, deny access (fail-closed)
    if (!expectedKey) {
        logger.error('ADMIN_API_KEY not configured - denying access to admin routes');
        return res.status(500).json({
            error: 'Server configuration error',
            message: 'Admin access not configured: ADMIN_API_KEY is not set'
        });
    }

    // Check if key matches
    if (!apiKey || apiKey !== expectedKey) {
        logger.warn(`Unauthorized admin access attempt with key: ${apiKey ? apiKey.substring(0, 4) + '...' : 'none'}`);
        return res.status(401).json({
            error: 'Unauthorized',
            message: 'Invalid or missing ADMIN_API_KEY'
        });
    }

    logger.debug('Admin request authorized');
    next();
};

/**
 * Initialize admin routes with service references
 * @param {Object} services - Object containing service instances
 */
function initializeAdminRoutes(services) {
    cacheService = services.cacheService;
    databaseService = services.databaseService;
    lineupService = services.lineupService;

    router.use(authenticateAdmin);
}

/**
 * GET /db-stats
 * Get database statistics and connection info
 */
router.get('/db-stats', async (req, res) => {
    try {
        if (!databaseService) return res.status(503).json({ error: 'Database service not available' });

        const stats = await databaseService.getStats();
        const { getInfo } = dbUtils;
        const dbInfo = getInfo();

        res.json({
            ...stats,
            database: {
                size: dbInfo.size,
                path: dbInfo.path,
                pageSize: dbInfo.pageSize,
                pageCount: dbInfo.pageCount,
                journalMode: dbInfo.journalMode
            },
            timestamp: new Date().toISOString()
        });
    } catch (error) {
        logger.error('Error getting database stats:', error);
        res.status(500).json({
            error: 'Failed to retrieve database statistics',
            message: 'Unable to query database statistics at this time. Please try again later.',
            details: process.env.NODE_ENV === 'development' ? error.message : undefined
        });
    }
});

router.get('/cache-stats', (req, res) => {
    try {
        if (!cacheService) return res.status(503).json({ error: 'Cache service not available' });

        const cacheStats = cacheService.getStats();
        res.json(cacheStats);
    } catch (error) {
        logger.error('Error getting cache stats:', error);
        res.status(500).json({
            error: 'Failed to retrieve cache statistics',
            message: 'Unable to retrieve cache statistics at this time. Please try again later.',
            details: process.env.NODE_ENV === 'development' ? error.message : undefined
        });
    }
});

router.post('/clear-cache', async (req, res) => {
    try {
        if (!cacheService) return res.status(503).json({ error: 'Cache service not available' });

        const cleared = await cacheService.clearExpired();
        res.json({
            success: true,
            message: 'Expired cache cleared',
            cleared
        });
    } catch (error) {
        logger.error('Error clearing cache:', error);
        res.status(500).json({
            error: 'Failed to clear cache',
            message: 'Unable to clear expired cache entries at this time. Please try again later.',
            details: process.env.NODE_ENV === 'development' ? error.message : undefined
        });
    }
});

router.get('/pricing-diagnostics', (req, res) => {
    try {
        if (!lineupService) return res.status(503).json({ error: 'Lineup service not available' });

        const pricingData = lineupService.state.pricingData;
        const now = new Date();

        // Calculate pricing data age
        const pricingAge = pricingData.lastUpdated
            ? (now - new Date(pricingData.lastUpdated)) / 1000
            : null;

        // Check for stale pricing data (duplicating logic for now or should export from service)
        const stalePricing = pricingAge > 600;

        // Get pricing sources summary
        const sourcesSummary = {};
        for (const [, data] of pricingData.sources) {
            const source = data.source;
            if (!sourcesSummary[source]) {
                sourcesSummary[source] = 0;
            }
            sourcesSummary[source]++;
        }

        // Get recent inconsistencies
        const recentInconsistencies = pricingData.inconsistencies
            .filter(inc => {
                const age = (now - new Date(inc.timestamp)) / 1000;
                return age < 3600; // Last hour
            })
            .slice(0, 10); // Top 10

        res.json({
            pricingDataAge: pricingAge ? Math.round(pricingAge) : null,
            isStale: stalePricing,
            totalTrackedPrices: pricingData.sources.size,
            sourcesSummary,
            recentInconsistencies,
            inconsistenciesCount: pricingData.inconsistencies.length,
            lastUpdated: pricingData.lastUpdated,
            timestamp: now.toISOString()
        });
    } catch (error) {
        logger.error('Error in /api/pricing-diagnostics:', error);
        res.status(500).json({
            error: 'Failed to retrieve pricing diagnostics',
            message: 'Unable to retrieve pricing information at this time. Please try again later.',
            details: process.env.NODE_ENV === 'development' ? error.message : undefined
        });
    }
});

module.exports = { router, initializeAdminRoutes };
