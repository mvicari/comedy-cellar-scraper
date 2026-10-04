// Load environment variables
require('dotenv').config();

const express = require('express');
const cors = require('cors');
const path = require('path');
const compression = require('compression');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');

// Custom modules
const logger = require('./utils/logger').child('Server');
const config = require('./config/default');
const { initializeDatabase, closeDatabase, sqlite } = require('./db/config');

// Middleware
const timeoutMiddleware = require('./middleware/timeout');
const requestIdMiddleware = require('./middleware/requestId');
const { createAdminSession, requireAdminPageSession } = require('./middleware/adminSession');

// Services
const AnalyticsStore = require('./lib/AnalyticsStore');
const DatabaseService = require('./services/DatabaseService');
const CacheService = require('./services/CacheService');
const MonitoringService = require('./services/MonitoringService');
const LineupService = require('./services/LineupService');
const PushService = require('./services/PushService');
const SchedulerService = require('./services/SchedulerService');

// Routes
const apiRoutes = require('./routes/api');
const monitoringRoutes = require('./routes/monitoring');
const analyticsRoutes = require('./routes/analytics');
const adminRoutes = require('./routes/admin');
const pushRoutes = require('./routes/push');
const { createAdminSessionRouter } = require('./routes/adminSession');

// Initialize services
const analyticsStore = new AnalyticsStore();
const databaseService = new DatabaseService();
const cacheService = new CacheService({
    maxEntries: config.cache.maxEntries,
    maxSizeMB: config.cache.maxCacheSizeMB,
    cleanupIntervalMs: config.cache.cleanupInterval,
    defaultTTL: config.cache.defaultTTL
});
const monitoringService = new MonitoringService();
const pushService = new PushService();
const lineupService = new LineupService(cacheService, pushService);
const schedulerService = new SchedulerService(lineupService);

// Initialize Routes with Services
apiRoutes.initializeLineupService(lineupService);
monitoringRoutes.initializeMonitoringRoutes(monitoringService);
analyticsRoutes.initializeAnalyticsRoutes(analyticsStore);
adminRoutes.initializeAdminRoutes({ cacheService, databaseService, lineupService });
pushRoutes.initializePushRoutes(pushService);

// Initialize database and warm up cache
initializeDatabase().then(success => {
    if (success) {
        logger.info('Database initialized successfully');
        // Warm up cache with common data
        cacheService.warmUp().catch(error => {
            logger.error('Cache warm-up failed:', error);
        });
    } else {
        logger.error('Failed to initialize database');
    }
}).catch(error => {
    logger.error('Database initialization error:', error);
});

const adminSession = createAdminSession({ config: config.session, database: sqlite });

// Setup rate limiting
const apiLimiter = rateLimit({
    windowMs: config.rateLimit?.windowMs || 15 * 60 * 1000,
    max: config.rateLimit?.maxRequests || 100,
    standardHeaders: true,
    legacyHeaders: false,
    message: 'Too many requests, please try again later'
});

// Count only unsuccessful protected requests toward the tighter authentication limit.
const adminAuthLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    message: { error: 'Too many authentication attempts, please try again later' }
});

// Unauthenticated writes to disk (push subscriptions): much tighter than reads.
const pushWriteLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => req.method !== 'POST',
    message: { error: 'Too many requests, please try again later' }
});

const adminLoginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    message: { error: 'Too many login attempts, please try again later' }
});

const app = express();
// Trust proxy when running in containerized environments
app.set('trust proxy', 1);
const PORT = config.server?.port || 3000;

// Middleware
// Content Security Policy.
// Everything this app loads is same-origin: there are no CDN scripts, stylesheets, or
// fonts (verified — `public/` references none), so the allowlist stays at 'self'.
// scriptSrc has no 'unsafe-inline': index.html carries no inline <script>, which means
// injected markup cannot execute even if a scraped value slips through unescaped.
// styleSrc keeps 'unsafe-inline' because the markup uses inline style attributes.
app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            styleSrc: ["'self'", "'unsafe-inline'"],
            scriptSrc: ["'self'"],
            imgSrc: ["'self'", 'data:', 'https:'],
            connectSrc: ["'self'"],
            fontSrc: ["'self'"],
            objectSrc: ["'none'"],
            baseUri: ["'self'"],
            formAction: ["'self'"],
            frameAncestors: ["'none'"],
            upgradeInsecureRequests: []
        }
    }
}));
app.use(compression());

// Configure CORS with restricted origins
const corsBaseOptions = {
    credentials: config.cors.credentials,
    methods: config.cors.methods,
    allowedHeaders: config.cors.allowedHeaders
};

app.use(cors((req, callback) => {
    const origin = req.get('Origin');
    // Allow requests with no origin (like mobile apps, curl requests)
    if (!origin) return callback(null, { ...corsBaseOptions, origin: true });

    // The page's own module scripts send an Origin header even though they are
    // same-origin. Rejecting them breaks the whole site on any host that is not in the
    // allowlist (alternate hostname, another local port), so same-origin always passes.
    const sameOrigin = origin === `${req.protocol}://${req.get('host')}`;
    if (sameOrigin || config.cors.allowedOrigins.includes(origin)) {
        return callback(null, { ...corsBaseOptions, origin: true });
    }

    logger.warn(`CORS request from unauthorized origin: ${origin}`);
    const error = new Error('CORS policy: Origin not allowed');
    error.status = 403;
    callback(error);
}));
// Analytics batches are admin-key authenticated and may be larger; everything else is tiny
// (push subscriptions, login). Mounted first: once parsed, the global parser skips the body.
app.use('/api/analytics', express.json({ limit: '256kb' }));
app.use(express.json({ limit: '16kb' }));
// Sessions only matter for the admin UI and API; skip the store lookup for static assets.
app.use(['/admin', '/api'], adminSession.middleware);

// Normalize Permissions-Policy
app.use((req, res, next) => {
    try {
        res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
    } catch (error) {
        logger.warn('Failed to set Permissions-Policy header:', error.message);
    }
    next();
});

// HTTPS enforcement in production
if (process.env.NODE_ENV === 'production') {
    app.use((req, res, next) => {
        const forwardedProto = req.header('x-forwarded-proto');
        if (forwardedProto !== 'https') {
            return res.redirect(301, 'https://' + req.header('host') + req.url);
        }

        // HSTS header
        res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
        next();
    });
}

// Apply middleware
app.use(requestIdMiddleware());
// A manual refresh is a full scrape and legitimately outlasts the generic request timeout.
app.use(timeoutMiddleware(60000, { skip: (req) => req.path === '/api/refresh' }));

const adminSessionRouter = createAdminSessionRouter({
    config: config.session,
    getAdminKey: () => process.env.ADMIN_API_KEY,
    logger
});

app.use('/admin', (req, res, next) => {
    if (req.method === 'POST' && req.path === '/login') {
        return adminLoginLimiter(req, res, next);
    }
    return next();
}, adminSessionRouter);

app.get('/admin/login', (req, res) => {
    if (req.session?.adminAuthenticated === true) return res.redirect(303, '/admin');
    res.setHeader('Cache-Control', 'no-store');
    return res.sendFile(path.join(__dirname, 'public', 'admin-login.html'));
});

app.get('/admin', requireAdminPageSession, (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    return res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

// Never expose the protected dashboard through its underlying static filename.
app.get('/admin.html', (req, res) => res.redirect(303, '/admin'));
app.get('/admin-login.html', (req, res) => res.redirect(303, '/admin/login'));

// Static files with caching headers.
// `immutable` is only safe for URLs that change when the content does, i.e. those carrying a
// ?v= cache-buster. Unversioned code must revalidate or users stay on stale JS/CSS after a deploy.
const VERSIONED_ASSET_EXTENSIONS = ['.css', '.js', '.mjs', '.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp',
    '.woff', '.woff2', '.ttf', '.eot'];
const CODE_EXTENSIONS = ['.css', '.js', '.mjs'];

function setStaticHeaders(res, filePath) {
    const basename = path.basename(filePath);
    const ext = path.extname(filePath).toLowerCase();

    if (basename === 'sw.js') {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
        return;
    }

    if (basename === 'index.html' || basename.startsWith('admin') || ext === '.html') {
        res.setHeader('Cache-Control', 'no-cache, must-revalidate');
        return;
    }

    if (VERSIONED_ASSET_EXTENSIONS.includes(ext)) {
        const version = res.req && res.req.query && res.req.query.v;
        if (typeof version === 'string' && version) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else if (CODE_EXTENSIONS.includes(ext)) {
            // Cheap 304s via ETag/Last-Modified from express.static
            res.setHeader('Cache-Control', 'no-cache');
        } else {
            res.setHeader('Cache-Control', 'public, max-age=86400');
        }
        return;
    }

    if (ext === '.json') {
        res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=3600');
        return;
    }

    res.setHeader('Cache-Control', 'public, max-age=3600');
}

app.use(express.static('public', { setHeaders: setStaticHeaders }));

// Monitoring middleware for request tracking
app.use(monitoringService.middleware());

// Simple health check endpoint for DigitalOcean (no rate limiting)
app.get('/health', (req, res) => {
    res.json({
        status: 'healthy',
        uptime: process.uptime(),
        timestamp: new Date().toISOString(),
        service: 'comedy-cellar-scraper'
    });
});

// Mount API Routes
// Apply the general limiter exactly once. Repeating it on every `app.use('/api', ...)` line
// charged a request once per mount it passed through (2-4x), cutting the real limit to 25-50%.
app.use('/api', apiLimiter);
app.use(['/api/metrics', '/api/performance'], adminAuthLimiter);
app.use('/api', monitoringRoutes.router); // Monitoring routes (health, metrics, performance)
app.use('/api/refresh', adminAuthLimiter); // Tight failure limit before route-level admin authentication
app.use('/api', apiRoutes.router); // General API routes (lineup, locations, stats, refresh)
app.use('/api/analytics', adminAuthLimiter, analyticsRoutes.router); // Analytics routes
app.use('/api/push', pushWriteLimiter);
app.use('/api', pushRoutes.router); // Web Push subscription routes
// Admin router applies auth middleware to everything that reaches it — keep it last
app.use('/api', adminAuthLimiter, adminRoutes.router); // Admin routes

// Serve the main page
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Favicon redirect - browsers request .ico by default
app.get('/favicon.ico', (req, res) => {
    res.redirect(302, '/favicon.svg');
});

// Final error handler: never leak stack traces or internal messages to clients.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
    const status = err.status || err.statusCode || 500;
    if (res.headersSent) return res.end();

    if (status >= 500) {
        logger.error(`Unhandled error on ${req.method} ${req.originalUrl}:`, err);
        return res.status(500).json({ error: 'Internal server error' });
    }
    const messages = {
        400: 'Bad request',
        403: 'Forbidden',
        413: 'Payload too large'
    };
    return res.status(status).json({ error: messages[status] || 'Request failed' });
});

// Graceful shutdown handler
let isShuttingDown = false;

const handleShutdown = async (signal) => {
    if (isShuttingDown) {
        logger.info('Already shutting down, ignoring signal');
        return;
    }

    isShuttingDown = true;
    logger.info(`Received ${signal}, initiating graceful shutdown...`);

    try {
        // Stop accepting new connections
        server.close(async () => {
            logger.info('HTTP server closed');

            // Stop scheduler
            if (schedulerService && typeof schedulerService.stop === 'function') {
                await schedulerService.stop();
                logger.info('Scheduler stopped');
            }

            if (cacheService && typeof cacheService.stop === 'function') {
                cacheService.stop();
                logger.info('Cache service stopped');
            }

            if (monitoringService && typeof monitoringService.stop === 'function') {
                monitoringService.stop();
                logger.info('Monitoring service stopped');
            }

            if (adminSession.store) {
                adminSession.store.stop();
                logger.info('Admin session store stopped');
            }

            await analyticsStore.cleanup();
            logger.info('Analytics store stopped');

            closeDatabase();
            logger.info('Database connection closed');

            logger.info('Graceful shutdown completed');
            process.exit(0);
        });

        // Force shutdown after timeout
        setTimeout(() => {
            logger.warn('Forcing shutdown after timeout');
            process.exit(1);
        }, 30000); // 30 second timeout
    } catch (error) {
        logger.error('Error during graceful shutdown:', error);
        process.exit(1);
    }
};

// Register shutdown handlers
process.on('SIGTERM', () => handleShutdown('SIGTERM'));
process.on('SIGINT', () => handleShutdown('SIGINT'));

// Handle uncaught exceptions
process.on('uncaughtException', (error) => {
    logger.error('Uncaught Exception:', error);
    handleShutdown('uncaughtException');
});

// Handle unhandled promise rejections
process.on('unhandledRejection', (reason, promise) => {
    logger.error('Unhandled Rejection at:', promise, 'reason:', reason);
    handleShutdown('unhandledRejection');
});

// Start server
const server = app.listen(PORT, () => {
    logger.info(`Comedy Cellar Scraper running on http://localhost:${PORT}`);

    // Start scheduler
    schedulerService.start();

    // Initial data fetch - run asynchronously so it doesn't block startup
    // Use setImmediate to let the server fully initialize before starting refresh
    setImmediate(async () => {
        try {
            await schedulerService.triggerManualRefresh();
        } catch (err) {
            logger.error('Initial data refresh failed:', err.message);
            // Server continues running even if initial refresh fails
            // The scheduled cron job will retry later
        }
    });
});

module.exports = server; // Export for testing
