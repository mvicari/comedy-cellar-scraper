/**
 * Error Handler Utility
 * Provides consistent error handling and logging across the application
 */

const logger = require('./logger').child('ErrorHandler');

/**
 * Application Error Types
 */
const ErrorTypes = {
    VALIDATION_ERROR: 'ValidationError',
    NOT_FOUND: 'NotFound',
    INTERNAL_ERROR: 'InternalError',
    AUTH_ERROR: 'AuthenticationError',
    AUTHORIZATION_ERROR: 'AuthorizationError',
    RATE_LIMIT_ERROR: 'RateLimitError',
    TIMEOUT_ERROR: 'TimeoutError',
    EXTERNAL_API_ERROR: 'ExternalAPIError',
    DATABASE_ERROR: 'DatabaseError',
    CACHE_ERROR: 'CacheError',
    SCRAPER_ERROR: 'ScraperError'
};

/**
 * Create a standardized error object
 * @param {string} type - Error type from ErrorTypes
 * @param {string} message - Human-readable error message
 * @param {Error} originalError - Original error object
 * @param {Object} details - Additional error details
 * @returns {Object} Standardized error object
 */
function createError(type, message, originalError = null, details = null) {
    const error = new Error(message);
    error.type = type;
    error.code = type;
    error.originalError = originalError;
    error.details = details;
    error.timestamp = new Date().toISOString();

    logger.error(`[${type}] ${message}`, {
        originalError: originalError ? originalError.message : 'none',
        details
    });

    return error;
}

/**
 * Create a validation error
 * @param {string} message - Validation message
 * @param {Object} details - Validation details
 * @returns {Error} Validation error
 */
function validationError(message, details = null) {
    return createError(ErrorTypes.VALIDATION_ERROR, message, null, details);
}

/**
 * Create a not found error
 * @param {string} resource - Resource that was not found
 * @returns {Error} Not found error
 */
function notFoundError(resource) {
    return createError(ErrorTypes.NOT_FOUND, `${resource} not found`);
}

/**
 * Create an authentication error
 * @param {string} message - Auth error message
 * @returns {Error} Authentication error
 */
function authenticationError(message) {
    return createError(ErrorTypes.AUTH_ERROR, message);
}

/**
 * Create an authorization error
 * @param {string} message - Authz error message
 * @returns {Error} Authorization error
 */
function authorizationError(message) {
    return createError(ErrorTypes.AUTHORIZATION_ERROR, message);
}

/**
 * Create an internal error
 * @param {string} message - Error message
 * @param {Error} originalError - Original error
 * @returns {Error} Internal error
 */
function internalError(message, originalError = null) {
    return createError(ErrorTypes.INTERNAL_ERROR, message, originalError);
}

/**
 * Create a timeout error
 * @param {string} operation - Operation that timed out
 * @param {number} timeoutMs - Timeout in milliseconds
 * @returns {Error} Timeout error
 */
function timeoutError(operation, timeoutMs) {
    const message = `${operation} timed out after ${timeoutMs}ms`;
    return createError(ErrorTypes.TIMEOUT_ERROR, message);
}

/**
 * Wrap an async function with error handling
 * @param {Function} fn - Async function to wrap
 * @param {Object} context - Context for error logging
 * @param {string} context.operation - Operation name
 * @returns {Promise} Wrapped promise
 */
async function withErrorHandling(fn, context = {}) {
    const { operation = 'unknown' } = context;

    try {
        return await fn();
    } catch (error) {
        // Check if it's already a standardized error
        if (error.type && error.code) {
            logger.warn(`[${error.type}] Operation '${operation}' failed: ${error.message}`, {
                context,
                stack: error.stack
            });
            throw error;
        }

        // Wrap unhandled errors
        const handledError = internalError(
            `Operation '${operation}' failed: ${error.message}`,
            error
        );

        throw handledError;
    }
}

/**
 * Handle async route handler errors
 * @param {Function} handler - Route handler function
 * @returns {Function} Express middleware
 */
function asyncRouteHandler(handler) {
    return async (req, res, next) => {
        try {
            return await handler(req, res, next);
        } catch (error) {
            logger.error('Route handler error:', {
                route: req.path,
                method: req.method,
                error: error.message,
                stack: error.stack
            });

            // Check for validation errors (400)
            if (error.type === ErrorTypes.VALIDATION_ERROR) {
                return res.status(400).json({
                    success: false,
                    error: error.type,
                    message: error.message,
                    details: error.details
                });
            }

            // Check for not found errors (404)
            if (error.type === ErrorTypes.NOT_FOUND) {
                return res.status(404).json({
                    success: false,
                    error: error.type,
                    message: error.message
                });
            }

            // Check for auth errors (401)
            if (error.type === ErrorTypes.AUTH_ERROR) {
                return res.status(401).json({
                    success: false,
                    error: error.type,
                    message: error.message
                });
            }

            // Check for authz errors (403)
            if (error.type === ErrorTypes.AUTHORIZATION_ERROR) {
                return res.status(403).json({
                    success: false,
                    error: error.type,
                    message: error.message
                });
            }

            // Check for timeout errors (504)
            if (error.type === ErrorTypes.TIMEOUT_ERROR) {
                return res.status(504).json({
                    success: false,
                    error: error.type,
                    message: error.message
                });
            }

            // Default internal error (500)
            return res.status(500).json({
                success: false,
                error: error.type,
                message: 'An unexpected error occurred',
                details: error.message
            });
        }
    };
}

module.exports = {
    ErrorTypes,
    createError,
    validationError,
    notFoundError,
    authenticationError,
    authorizationError,
    internalError,
    timeoutError,
    withErrorHandling,
    asyncRouteHandler
};
