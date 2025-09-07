const winston = require('winston');
const path = require('path');
const config = require('../config/default');

// Create logs directory if it doesn't exist
const fs = require('fs');
const logDir = path.dirname(config.logging.file);
if (!fs.existsSync(logDir)) {
    fs.mkdirSync(logDir, { recursive: true });
}

// Define log format
const logFormat = winston.format.combine(
    winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
    winston.format.errors({ stack: true }),
    winston.format.splat(),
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
                winston.format.simple()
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

module.exports = logger;
