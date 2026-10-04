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

const MAX_ENDPOINT_LENGTH = 2048;
const MAX_KEY_LENGTH = 256;
const MAX_FAVORITES = 500;

/**
 * Subscriptions are written to disk and later POSTed to by the server, so only
 * accept a real public https push endpoint and copy just the fields web-push uses.
 * @returns {Object|null} Sanitized subscription, or null if invalid
 */
function sanitizeSubscription(subscription) {
    if (!subscription || typeof subscription.endpoint !== 'string' ||
        subscription.endpoint.length > MAX_ENDPOINT_LENGTH) {
        return null;
    }

    let url;
    try {
        url = new URL(subscription.endpoint);
    } catch {
        return null;
    }
    const host = url.hostname;
    const isIpLiteral = /^[\d.]+$/.test(host) || host.includes(':') || host.startsWith('[');
    if (url.protocol !== 'https:' || isIpLiteral || !host.includes('.') || host === 'localhost' ||
        host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local')) {
        return null;
    }

    const clean = { endpoint: subscription.endpoint };
    if (typeof subscription.expirationTime === 'number') clean.expirationTime = subscription.expirationTime;
    if (subscription.keys && typeof subscription.keys === 'object') {
        clean.keys = {};
        for (const name of ['p256dh', 'auth']) {
            const value = subscription.keys[name];
            if (value === undefined) continue;
            if (typeof value !== 'string' || value.length > MAX_KEY_LENGTH) return null;
            clean.keys[name] = value;
        }
    }
    return clean;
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
        const clean = sanitizeSubscription(subscription);
        if (!clean || (favorites !== undefined && !Array.isArray(favorites)) ||
            (favorites && favorites.length > MAX_FAVORITES)) {
            return res.status(400).json({ error: 'Invalid subscription' });
        }
        await pushService.subscribe(clean, favorites);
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
        if (typeof endpoint !== 'string' || endpoint.length > MAX_ENDPOINT_LENGTH) {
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
