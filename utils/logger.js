const winston = require('winston');
const path = require('path');
const { AsyncLocalStorage } = require('async_hooks');
const config = require('../config/default');

// Create logs directory if it doesn't exist
const fs = require('fs');
const logDir = path.dirname(config.logging.file);
if (!fs.existsSync(logDir)) {
    fs.mkdirSync(logDir, { recursive: true });
}

// Create AsyncLocalStorage for correlation context
const asyncLocalStorage = new AsyncLocalStorage();

/**
 * Get current correlation ID from async context
 * @returns {string|null} Correlation ID or null
 */
function getCorrelationId() {
    const store = asyncLocalStorage.getStore();
    return store?.correlationId || null;
}

/**
 * Run function within a correlation context
 * @param {Function} fn - Function to run
 * @param {string} correlationId - Correlation ID
 * @returns {*} Function result
 */
function runWithCorrelationId(fn, correlationId) {
    return asyncLocalStorage.run({ correlationId }, fn);
}

// Define log format with correlation ID support
const logFormat = winston.format.combine(
    winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
    winston.format.errors({ stack: true }),
    winston.format.splat(),
    winston.format((info) => {
        // Add correlation ID from async context if available
        const correlationId = getCorrelationId();
        if (correlationId) {
            info.correlationId = correlationId;
        }
        return info;
    })(),
    winston.format.json()
);

// Create logger instance
const logger = winston.createLogger({
    level: config.logging.level,
    format: logFormat,
    transports: [
        // Console transport
        new winston.transports.Console({
            format: winston.format.combine(
                winston.format.colorize(),
                winston.format.printf(({ level, message, timestamp, module, correlationId, ...meta }) => {
                    const corrId = correlationId ? `[${correlationId}] ` : '';
                    const mod = module ? `[${module}] ` : '';
                    const metaStr = Object.keys(meta).length > 0 ? JSON.stringify(meta) : '';
                    return `${timestamp} ${level}: ${corrId}${mod}${message} ${metaStr}`;
                })
            )
        })
    ]
});

// Add file transport in production
if (config.server.env === 'production') {
    logger.add(new winston.transports.File({
        filename: config.logging.file,
        maxsize: 5242880, // 5MB
        maxFiles: 5
    }));
}

// Create child loggers for different modules
logger.child = function (module) {
    return {
        debug: (message, meta = {}) => logger.debug(message, { module, ...meta }),
        info: (message, meta = {}) => logger.info(message, { module, ...meta }),
        warn: (message, meta = {}) => logger.warn(message, { module, ...meta }),
        error: (message, meta = {}) => logger.error(message, { module, ...meta })
    };
};

// Export correlation context utilities
logger.getCorrelationId = getCorrelationId;
logger.runWithCorrelationId = runWithCorrelationId;
logger.asyncLocalStorage = asyncLocalStorage;

module.exports = logger;
