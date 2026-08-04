/**
 * Admin authentication middleware
 *
 * Single source of truth for admin credential checks. Used by the admin router,
 * the /admin dashboard page, and any individually-protected endpoint (e.g. the
 * manual refresh trigger).
 *
 * Fails closed: if ADMIN_API_KEY is not configured, access is denied.
 *
 * @module middleware
 */
const crypto = require('crypto');
const logger = require('../utils/logger').child('AdminAuth');

/**
 * Constant-time string comparison that tolerates differing lengths.
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
function safeEqual(a, b) {
    const bufA = Buffer.from(String(a));
    const bufB = Buffer.from(String(b));
    if (bufA.length !== bufB.length) {
        // Still burn a comparison so timing does not leak length.
        crypto.timingSafeEqual(bufA, bufA);
        return false;
    }
    return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Build an admin auth middleware.
 * @param {Object} [options]
 * @param {string} [options.label] - Label used in log lines for the protected surface
 * @returns {Function} Express middleware
 */
function adminAuth(options = {}) {
    const label = options.label || 'admin routes';

    return (req, res, next) => {
        const apiKey = req.headers['x-admin-api-key'] || req.query.apiKey;
        const expectedKey = process.env.ADMIN_API_KEY;

        if (!expectedKey) {
            logger.error(`ADMIN_API_KEY not configured - denying access to ${label}`);
            return res.status(500).json({
                error: 'Server configuration error',
                message: 'Admin access not configured: ADMIN_API_KEY is not set'
            });
        }

        if (!apiKey || !safeEqual(apiKey, expectedKey)) {
            logger.warn(`Unauthorized access attempt to ${label}`);
            return res.status(401).json({
                error: 'Unauthorized',
                message: 'Set the X-Admin-API-Key header or add ?apiKey=<key> to this request'
            });
        }

        logger.debug(`Admin request authorized for ${label}`);
        next();
    };
}

module.exports = adminAuth;
module.exports.safeEqual = safeEqual;
