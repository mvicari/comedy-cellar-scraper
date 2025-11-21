/**
 * API Routes
 * Handles all REST API endpoints
 */
const express = require('express');
const router = express.Router();

// Store reference to lineup service
let lineupService = null;

/**
 * Initialize lineup service
 * @param {LineupService} service
 */
function initializeLineupService(service) {
    lineupService = service;
}

/**
 * GET /api/lineup
 * Get comedy lineup with optional filtering
 */
router.get('/lineup', async (req, res) => {
    try {
        const { date, location } = req.query;

        if (!lineupService) {
            return res.status(503).json({
                error: 'Lineup service not available',
                message: 'Please try again in a few moments'
            });
        }

        // Get lineup with filters
        const lineupData = await lineupService.getLineup({ date, location });
        
        if (!lineupData) {
             return res.status(503).json({
                error: 'Lineup data not available',
                message: 'Please try again in a few moments'
            });
        }

        res.json({
            shows: lineupData.shows,
            totalShows: lineupData.totalShows,
            lastUpdated: lineupData.lastUpdated,
            filters: {
                date: date || null,
                location: location || null
            }
        });
    } catch (error) {
        console.error('Error fetching lineup:', error);
        res.status(500).json({
            error: 'Failed to fetch lineup',
            message: error.message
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
        console.error('Error fetching locations:', error);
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
            return res.status(503).json({
                error: 'Lineup service not available'
            });
        }

        const stats = lineupService.getStats();
        res.json(stats);
    } catch (error) {
        console.error('Error fetching stats:', error);
        res.status(500).json({
            error: 'Failed to fetch statistics',
            message: error.message
        });
    }
});

/**
 * POST /api/refresh
 * Manually trigger data refresh
 */
router.post('/refresh', async (req, res) => {
    try {
        if (!lineupService) {
            return res.status(503).json({
                error: 'Lineup service not available'
            });
        }

        console.log('Manual data refresh triggered via API');
        await lineupService.refreshLineup();

        res.json({
            success: true,
            message: 'Data refresh completed',
            lastUpdated: lineupService.state.lastUpdated
        });
    } catch (error) {
        console.error('Error during manual refresh:', error);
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
