/**
 * Request ID Tracking Middleware
 * Adds unique request ID to every request for tracing
 */

const { v4: uuidv4 } = require('uuid');

/**
 * Create request ID tracking middleware
 * @returns {Function} Express middleware
 */
function requestIdMiddleware() {
    return (req, res, next) => {
        req.id = uuidv4();
        res.setHeader('X-Request-ID', req.id);
        next();
    };
}

module.exports = requestIdMiddleware;
