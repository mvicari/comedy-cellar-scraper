/**
 * Security middleware configuration
 */
const helmet = require('helmet');
const cors = require('cors');
const config = require('../config');

/**
 * Configure security middleware
 * @param {Express.Application} app - Express application instance
 */
function setupSecurity(app) {
    // CORS configuration
    app.use(cors(config.cors));

    // Helmet security headers
    app.use(helmet(config.security.helmet));

    // Additional security headers
    app.use((req, res, next) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('X-Frame-Options', 'DENY');
        res.setHeader('X-XSS-Protection', '1; mode=block');
        res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
        next();
    });

    console.log('🔒 Security middleware configured');
}

module.exports = { setupSecurity };

