/**
 * Standard API Response Format Utility
 * Provides consistent response format across all API routes
 * @module middleware/responseHandler
 */

/**
 * Create success response
 * @param {any} data - Response data
 * @param {string} message - Success message (optional)
 * @returns {Object} Standardized success response
 */
function successResponse(data, message = 'Success') {
    return {
        success: true,
        data,
        message
    };
}

/**
 * Create error response
 * @param {string} error - Error type
 * @param {string} message - Error message
 * @param {any} details - Additional error details (optional)
 * @param {number} status - HTTP status code (default 500)
 * @returns {Object} Standardized error response
 */
function errorResponse(error, message, details = null, status = 500) {
    const response = {
        success: false,
        error,
        message,
        status
    };

    if (details) {
        response.details = details;
    }

    return response;
}

/**
 * Send success response with status 200
 * @param {Object} res - Express response object
 * @param {any} data - Response data
 * @param {string} message - Success message (optional)
 */
function sendSuccess(res, data, message) {
    return res.status(200).json(successResponse(data, message));
}

/**
 * Send error response with status
 * @param {Object} res - Express response object
 * @param {string} error - Error type
 * @param {string} message - Error message
 * @param {any} details - Additional error details (optional)
 * @param {number} status - HTTP status code (default 500)
 */
function sendError(res, error, message, details = null, status = 500) {
    return res.status(status).json(errorResponse(error, message, details, status));
}

/**
 * Send validation error response with status 400
 * @param {Object} res - Express response object
 * @param {string} message - Error message
 * @param {any} details - Validation errors (optional)
 */
function sendValidationError(res, message, details = null) {
    return sendError(res, 'ValidationError', message, details, 400);
}

/**
 * Send not found error response with status 404
 * @param {Object} res - Express response object
 * @param {string} resource - Resource that was not found
 */
function sendNotFound(res, resource = 'Resource') {
    return sendError(res, 'NotFound', `${resource} not found`, null, 404);
}

/**
 * Wrap async route handlers with error handling
 * @param {Function} handler - Async route handler
 * @returns {Function} Express middleware
 */
function asyncHandler(handler) {
    return async (req, res, next) => {
        try {
            return await handler(req, res, next);
        } catch (error) {
            console.error('Route handler error:', error);
            return sendError(res, 'InternalError', 'An unexpected error occurred', null, 500);
        }
    };
}

module.exports = {
    successResponse,
    errorResponse,
    sendSuccess,
    sendError,
    sendValidationError,
    sendNotFound,
    asyncHandler
};
