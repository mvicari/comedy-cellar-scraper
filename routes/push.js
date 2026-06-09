/**
 * Web Push subscription routes
 */
const express = require('express');
const router = express.Router();
const logger = require('../utils/logger').child('PushRoutes');

let pushService = null;

function initializePushRoutes(service) {
    pushService = service;
}

const requireEnabled = (req, res, next) => {
    if (!pushService || !pushService.enabled) {
        return res.status(503).json({ error: 'Push notifications not configured' });
    }
    next();
};

/**
 * GET /api/push/public-key
 */
router.get('/push/public-key', requireEnabled, (req, res) => {
    res.json({ publicKey: pushService.publicKey });
});

/**
 * POST /api/push/subscribe
 * Body: { subscription: PushSubscription, favorites: string[] }
 * Also used to sync an updated favorites list for an existing subscription.
 */
router.post('/push/subscribe', requireEnabled, async (req, res) => {
    try {
        const { subscription, favorites } = req.body || {};
        if (!subscription || typeof subscription.endpoint !== 'string' ||
            !/^https:\/\//.test(subscription.endpoint)) {
            return res.status(400).json({ error: 'Invalid subscription' });
        }
        await pushService.subscribe(subscription, favorites);
        res.json({ success: true });
    } catch (error) {
        logger.error('Subscribe failed:', error.message);
        res.status(500).json({ error: 'Failed to store subscription' });
    }
});

/**
 * POST /api/push/unsubscribe
 * Body: { endpoint: string }
 */
router.post('/push/unsubscribe', requireEnabled, async (req, res) => {
    try {
        const { endpoint } = req.body || {};
        if (typeof endpoint !== 'string') {
            return res.status(400).json({ error: 'Invalid endpoint' });
        }
        const removed = await pushService.unsubscribe(endpoint);
        res.json({ success: true, removed });
    } catch (error) {
        logger.error('Unsubscribe failed:', error.message);
        res.status(500).json({ error: 'Failed to remove subscription' });
    }
});

module.exports = { router, initializePushRoutes };
