/**
 * Logger Factory
 * Provides a centralized way to get a logger instance with fallback
 * Eliminates the need for try/catch blocks around logger requires in every file
 */

let mainLogger = null;

/**
 * Get the main logger instance (creates fallback if needed)
 * @returns {Object} Logger instance
 */
function getMainLogger() {
    if (mainLogger) {
        return mainLogger;
    }

    try {
        mainLogger = require('./logger');
        return mainLogger;
    } catch (error) {
        // Return fallback logger that matches Winston's API
        mainLogger = {
            child: () => mainLogger,
            debug: (...args) => console.debug ? console.debug(...args) : console.log(...args),
            info: (...args) => console.info ? console.info(...args) : console.log(...args),
            warn: (...args) => console.warn(...args),
            error: (...args) => console.error(...args),
            log: (...args) => console.log(...args)
        };
        return mainLogger;
    }
}

/**
 * Create a child logger with a specific module name
 * @param {string} moduleName - Name of the module for log prefixing
 * @returns {Object} Child logger instance
 */
function createLogger(moduleName) {
    const logger = getMainLogger();
    return logger.child ? logger.child(moduleName) : logger;
}

/**
 * Reset the cached logger (useful for testing)
 */
function resetLogger() {
    mainLogger = null;
}

module.exports = {
    getMainLogger,
    createLogger,
    resetLogger
};
