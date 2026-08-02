const express = require('express');
const router = express.Router();
const logger = require('../utils/logger').child('MonitoringRoutes');
const { createAdminAuth } = require('../middleware/adminSession');

let monitoringService = null;
const authenticateAdmin = createAdminAuth({
    getExpectedKey: () => process.env.ADMIN_API_KEY,
    logger
});
const preventCaching = (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
};

function initializeMonitoringRoutes(service) {
    monitoringService = service;
}

router.get('/health', async (req, res) => {
    try {
        if (!monitoringService) {
            return res.status(503).json({ status: 'unhealthy', error: 'Monitoring service not initialized' });
        }
        const health = await monitoringService.getHealthCheck();
        const statusCode = health.status === 'healthy'
            ? 200
            : health.status === 'degraded' ? 207 : 503;
        res.status(statusCode).json(health);
    } catch (error) {
        logger.error('Error in health check:', error);
        res.status(503).json({
            status: 'unhealthy',
            error: error.message,
            timestamp: new Date().toISOString()
        });
    }
});

router.get('/metrics', preventCaching, authenticateAdmin, (req, res) => {
    try {
        if (!monitoringService) {
            return res.status(503).json({ error: 'Monitoring service not initialized' });
        }
        const metrics = monitoringService.getMetrics();
        res.json(metrics);
    } catch (error) {
        logger.error('Error getting metrics:', error);
        res.status(500).json({ error: 'Failed to retrieve metrics' });
    }
});

router.get('/performance', preventCaching, authenticateAdmin, (req, res) => {
    try {
        if (!monitoringService) {
            return res.status(503).json({ error: 'Monitoring service not initialized' });
        }
        const performance = monitoringService.getPerformanceStats();
        res.json(performance);
    } catch (error) {
        logger.error('Error getting performance stats:', error);
        res.status(500).json({ error: 'Failed to retrieve performance statistics' });
    }
});

module.exports = { router, initializeMonitoringRoutes };
