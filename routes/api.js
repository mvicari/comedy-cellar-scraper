/**
 * API Routes
 * Handles all REST API endpoints
 */
const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const logger = require('../utils/logger').child('ApiRoutes');
const ValidationService = require('../services/ValidationService');
const adminAuth = require('../middleware/adminAuth');

// ETag cache to reduce CPU overhead on repeated requests
const etagCache = new Map();
const ETAG_TTL_MS = 60000;

function generateETag(key, data) {
    const cached = etagCache.get(key);
    if (cached && Date.now() - cached.timestamp < ETAG_TTL_MS) {
        return cached.etag;
    }

    const etag = `"${crypto.createHash('md5').update(JSON.stringify(data)).digest('hex')}"`;
    etagCache.set(key, { etag, timestamp: Date.now() });

    if (etagCache.size > 100) {
        const now = Date.now();
        for (const [k, v] of etagCache.entries()) {
            if (now - v.timestamp > ETAG_TTL_MS) {
                etagCache.delete(k);
            }
        }
    }

    return etag;
}

// Store references to services
let lineupService = null;
let validationService = null;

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
        const etag = generateETag(etagKey, responseData);
        const clientEtag = req.get('If-None-Match');

        if (clientEtag === etag) {
            return res.status(304).end();
        }

        res.set('ETag', etag);
        res.set('Cache-Control', 'private, max-age=60');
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
        res.status(500).json({
            error: 'Failed to fetch locations',
            message: error.message
        });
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
        res.status(500).json({
            error: 'Failed to fetch statistics',
            message: error.message
        });
    }
});

/**
 * POST /api/refresh
 * Manually trigger data refresh.
 *
 * Admin-only: an unauthenticated trigger lets anyone force a full-horizon scrape,
 * which is expensive for this instance and for comedycellar.com.
 */
router.post('/refresh', adminAuth({ label: 'POST /api/refresh' }), async (req, res) => {
    try {
        if (!lineupService) {
            logger.error('Lineup service not available for refresh endpoint');
            return res.status(503).json({
                error: 'Lineup service not available'
            });
        }

        logger.info('Manual data refresh triggered via API');
        await lineupService.refreshLineup();

        res.json({
            success: true,
            message: 'Data refresh completed',
            lastUpdated: lineupService.state.lastUpdated
        });
    } catch (error) {
        logger.error('Error during manual refresh:', error);
        res.status(500).json({
            error: 'Failed to refresh data',
            message: error.message
        });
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
        memory: process.memoryUsage(),
        lineupService: lineupService ? 'available' : 'unavailable'
    };

    if (!lineupService) {
        health.status = 'degraded';
        res.status(206); // Partial content
    }

    res.json(health);
});

module.exports = { router, initializeLineupService };
