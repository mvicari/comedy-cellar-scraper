/**
 * Logger Factory Utility
 * Provides consistent logger initialization with fallback
 */

/**
 * Get a logger instance with fallback to console
 * @param {string} name - Module name for child logger
 * @returns {Object} Logger instance (with child() method) or console fallback
 */
function getLogger(name) {
    try {
        return require('./logger').child(name);
    } catch (error) {
        // Fallback to console logger if Winston is not available
        return {
            debug: console.debug || console.log,
            info: console.info,
            warn: console.warn,
            error: console.error
        };
    }
}

module.exports = { getLogger };
