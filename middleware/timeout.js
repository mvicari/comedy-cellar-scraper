/**
 * Request Timeout Middleware
 * Handles request timeouts for long-running operations
 */

const logger = require('../utils/logger').child('RequestTimeout');

/**
 * Create timeout middleware
 * @param {number} timeoutMs - Timeout in milliseconds
 * @returns {Function} Express middleware
 */
function timeoutMiddleware(timeoutMs = 60000) {
    return (req, res, next) => {
        const timeout = setTimeout(() => {
            if (!res.headersSent) {
                logger.warn(`Request timeout after ${timeoutMs}ms: ${req.method} ${req.url}`);
                return res.status(504).json({
                    success: false,
                    error: 'RequestTimeout',
                    message: 'Request took too long to complete',
                    status: 504
                });
            }
        }, timeoutMs);

        // Clear timeout when response completes
        res.on('finish', () => {
            clearTimeout(timeout);
        });

        res.on('close', () => {
            clearTimeout(timeout);
        });

        next();
    };
}

module.exports = timeoutMiddleware;
