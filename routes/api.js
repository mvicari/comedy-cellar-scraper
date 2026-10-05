/**
 * API Routes
 * Handles all REST API endpoints
 */
const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const logger = require('../utils/logger').child('ApiRoutes');
const ValidationService = require('../services/ValidationService');
const cellarHttp = require('../lib/cellarHttp');
const { createAdminAuth, requireCsrf } = require('../middleware/adminSession');

/**
 * Cheap validator derived from the data version (lastUpdated) plus the request shape.
 * Hashing the serialized payload cost O(payload) per key, and a per-key cache made the
 * ETag outlive the data it described for up to a minute after each refresh.
 */
function generateETag(key, lineupData, totalShows) {
    const version = `${lineupData.lastUpdated || ''}|${totalShows}|${key}`;
    return `W/"${crypto.createHash('sha1').update(version).digest('base64url')}"`;
}

// Store references to services
let lineupService = null;
let validationService = null;

const authenticateAdmin = createAdminAuth({
    getExpectedKey: () => process.env.ADMIN_API_KEY,
    logger
});

/**
 * Initialize services
 * @param {LineupService} service
 */
function initializeLineupService(service) {
    lineupService = service;
    validationService = new ValidationService();
}

/**
 * GET /api/lineup
 * Get comedy lineup with optional filtering and pagination
 * Query parameters: date (YYYY-MM-DD), location (string), page (number), limit (number)
 */
router.get('/lineup', async (req, res) => {
    try {
        // Validate query parameters
        const validationResult = validationService.validate('lineupQuery', req.query);
        if (!validationResult.isValid) {
            logger.warn('Invalid lineup query parameters:', validationResult.details);
            return res.status(400).json({
                error: 'Invalid query parameters',
                message: validationResult.error,
                details: validationResult.details
            });
        }

        const { date, location } = validationResult.data;

        // Validate pagination parameters
        const pagination = validationService.validatePagination(req.query);

        if (!lineupService) {
            logger.error('Lineup service not available');
            return res.status(503).json({
                error: 'Lineup service not available',
                message: 'Please try again in a few moments'
            });
        }

        // Get lineup with filters
        const lineupData = await lineupService.getLineup({ date, location });

        if (!lineupData) {
            logger.warn('Lineup data not available');
            return res.status(503).json({
                error: 'Lineup data not available',
                message: 'Please try again in a few moments'
            });
        }

        logger.debug(`Lineup fetched with filters: date=${date || 'none'}, location=${location || 'all'}`);

        // Apply pagination only if explicitly requested (for backward compatibility)
        const totalShows = lineupData.shows.length;
        const isPaginated = req.query.page !== undefined || req.query.limit !== undefined;

        let responseShows = lineupData.shows;
        let paginationInfo = null;

        if (isPaginated) {
            const totalPages = Math.ceil(totalShows / pagination.limit);
            const currentPage = Math.min(pagination.page, totalPages || 1);
            const startIndex = (currentPage - 1) * pagination.limit;
            const endIndex = startIndex + pagination.limit;
            responseShows = lineupData.shows.slice(startIndex, endIndex);

            paginationInfo = {
                page: currentPage,
                limit: pagination.limit,
                totalPages,
                hasNextPage: currentPage < totalPages,
                hasPrevPage: currentPage > 1
            };
        }

        const responseData = {
            shows: responseShows,
            totalShows,
            lastUpdated: lineupData.lastUpdated,
            filters: {
                date: date || null,
                location: location || null
            }
        };

        // Only include pagination info if paginated
        if (paginationInfo) {
            responseData.pagination = paginationInfo;
        }

        const etagKey = isPaginated
            ? `${date || 'all'}-${location || 'all'}-${pagination.page}-${pagination.limit}`
            : `${date || 'all'}-${location || 'all'}-all`;
        res.set('ETag', generateETag(etagKey, lineupData, totalShows));
        res.set('Cache-Control', 'private, max-age=60');

        if (req.fresh) {
            return res.status(304).end();
        }

        res.json(responseData);
    } catch (error) {
        logger.error('Error fetching lineup:', error);
        res.status(500).json({
            error: 'Failed to fetch lineup',
            message: 'Unable to fetch comedy lineup at this time. Please try again later or refresh the page.',
            details: process.env.NODE_ENV === 'development' ? error.message : undefined
        });
    }
});

/**
 * GET /api/locations
 * Get available venue locations
 */
router.get('/locations', async (req, res) => {
    try {
        if (!lineupService) {
            return res.status(503).json({
                error: 'Lineup service not available'
            });
        }

        const locations = lineupService.getLocations();
        res.json(locations);
    } catch (error) {
        logger.error('Error fetching locations:', error);
        res.status(500).json({ error: 'Failed to fetch locations' });
    }
});

/**
 * GET /api/stats
 * Get API and scraper statistics
 */
router.get('/stats', async (req, res) => {
    try {
        if (!lineupService) {
            logger.error('Lineup service not available for stats endpoint');
            return res.status(503).json({
                error: 'Lineup service not available'
            });
        }

        const stats = lineupService.getStats();
        res.json(stats);
    } catch (error) {
        logger.error('Error fetching stats:', error);
        res.status(500).json({ error: 'Failed to fetch statistics' });
    }
});

/**
 * POST /api/refresh
 * Manually trigger data refresh
 */
router.post('/refresh', authenticateAdmin, requireCsrf, async (req, res) => {
    try {
        if (!lineupService) {
            logger.error('Lineup service not available for refresh endpoint');
            return res.status(503).json({
                error: 'Lineup service not available'
            });
        }

        const cooldown = cellarHttp.getCooldown();
        if (cooldown.active) {
            const retryAfterSeconds = Math.max(1, Math.ceil((Date.parse(cooldown.until) - Date.now()) / 1000));
            res.set('Retry-After', String(retryAfterSeconds));
            return res.status(503).json({
                error: 'Refresh paused: comedycellar.com is rate-limiting us',
                until: cooldown.until
            });
        }

        logger.info('Manual data refresh triggered via API');
        await lineupService.refreshLineup();

        if (res.headersSent) return;
        res.json({
            success: true,
            message: 'Data refresh completed',
            lastUpdated: lineupService.state.lastUpdated
        });
    } catch (error) {
        logger.error('Error during manual refresh:', error);
        if (res.headersSent) return;
        res.status(500).json({ error: 'Failed to refresh data' });
    }
});

/**
 * GET /api/health
 * Health check endpoint
 */
router.get('/health', (req, res) => {
    const health = {
        status: 'healthy',
        timestamp: new Date().toISOString(),
        uptime: process.uptime(),
        lineupService: lineupService ? 'available' : 'unavailable'
    };

    if (!lineupService) {
        health.status = 'degraded';
        res.status(206); // Partial content
    }

    res.json(health);
});

module.exports = { router, initializeLineupService };
