/**
 * Request ID Tracking Middleware
 * Adds unique request ID to every request for tracing and sets correlation context for logging
 */

const { randomUUID } = require('crypto');
const logger = require('../utils/logger');

/**
 * Create request ID tracking middleware
 * @returns {Function} Express middleware
 */
function requestIdMiddleware() {
    return (req, res, next) => {
        // Generate or use existing request ID
        const requestId = req.headers['x-request-id'] || randomUUID();
        req.id = requestId;

        // Set response header
        res.setHeader('X-Request-ID', requestId);

        // Run the rest of the request handling within correlation context
        logger.runWithCorrelationId(() => {
            // Add request context to logger
            logger.defaultMeta = {
                ...logger.defaultMeta,
                requestId,
                method: req.method,
                url: req.url
            };

            // Log request start
            logger.debug('Request started', {
                requestId,
                method: req.method,
                url: req.url,
                userAgent: req.get('User-Agent'),
                ip: req.ip
            });

            // Track response time and log on finish
            const startTime = Date.now();
            res.on('finish', () => {
                const duration = Date.now() - startTime;
                logger.debug('Request completed', {
                    requestId,
                    method: req.method,
                    url: req.url,
                    statusCode: res.statusCode,
                    duration: `${duration}ms`
                });
            });

            next();
        }, requestId);
    };
}

module.exports = requestIdMiddleware;
