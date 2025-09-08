/**
 * API Routes
 * Handles all REST API endpoints
 */
const express = require('express');
const router = express.Router();
const ComprehensiveComedyCellarScraper = require('../comprehensive-scraper');

// Store reference to scraper instance
let scraperInstance = null;

/**
 * Initialize scraper instance
 * @param {ComprehensiveComedyCellarScraper} scraper
 */
function initializeScraper(scraper) {
    scraperInstance = scraper;
}

/**
 * GET /api/lineup
 * Get comedy lineup with optional filtering
 */
router.get('/lineup', async (req, res) => {
    try {
        const { date, location } = req.query;

        if (!scraperInstance) {
            return res.status(503).json({
                error: 'Scraper service not available',
                message: 'Please try again in a few moments'
            });
        }

        // Get all shows
        const allShows = scraperInstance.getAllShows();

        let filteredShows = [...allShows];

        // Apply date filter
        if (date) {
            filteredShows = filteredShows.filter(show => show.displayDate === date);
        }

        // Apply location filter
        if (location) {
            filteredShows = filteredShows.filter(show => {
                const venueMatch = show.venue === location;
                const locationMatch = show.location.toLowerCase().includes(location.toLowerCase());
                return venueMatch || locationMatch;
            });
        }

        res.json({
            shows: filteredShows,
            totalShows: filteredShows.length,
            lastUpdated: scraperInstance.lastUpdated || new Date().toISOString(),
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
        if (!scraperInstance) {
            return res.status(503).json({
                error: 'Scraper service not available'
            });
        }

        const locations = scraperInstance.getLocations();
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
        if (!scraperInstance) {
            return res.status(503).json({
                error: 'Scraper service not available'
            });
        }

        const stats = scraperInstance.getStats();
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
        if (!scraperInstance) {
            return res.status(503).json({
                error: 'Scraper service not available'
            });
        }

        console.log('Manual data refresh triggered via API');
        await scraperInstance.scrapeAllUpcomingShows();

        res.json({
            success: true,
            message: 'Data refresh completed',
            lastUpdated: scraperInstance.lastUpdated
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
        scraper: scraperInstance ? 'available' : 'unavailable'
    };

    if (!scraperInstance) {
        health.status = 'degraded';
        res.status(206); // Partial content
    }

    res.json(health);
});

module.exports = { router, initializeScraper };

