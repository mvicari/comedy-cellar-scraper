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
const { initializeDatabase } = require('./db/config');

// Middleware
const timeoutMiddleware = require('./middleware/timeout');
const requestIdMiddleware = require('./middleware/requestId');

// Services
const AnalyticsStore = require('./lib/AnalyticsStore');
const DatabaseService = require('./services/DatabaseService');
const CacheService = require('./services/CacheService');
const MonitoringService = require('./services/MonitoringService');
const LineupService = require('./services/LineupService');
const WebSocketService = require('./services/WebSocketService');
const SchedulerService = require('./services/SchedulerService');

// Routes
const apiRoutes = require('./routes/api');
const monitoringRoutes = require('./routes/monitoring');
const analyticsRoutes = require('./routes/analytics');
const adminRoutes = require('./routes/admin');

// Initialize services
const analyticsStore = new AnalyticsStore();
const databaseService = new DatabaseService();
const cacheService = new CacheService();
const monitoringService = new MonitoringService();
const lineupService = new LineupService(cacheService);
const webSocketService = new WebSocketService(monitoringService);
const schedulerService = new SchedulerService(lineupService, webSocketService);

// Initialize Routes with Services
apiRoutes.initializeLineupService(lineupService);
monitoringRoutes.initializeMonitoringRoutes(monitoringService);
analyticsRoutes.initializeAnalyticsRoutes(analyticsStore);
adminRoutes.initializeAdminRoutes({ cacheService, databaseService, lineupService });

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

// Setup rate limiting
const apiLimiter = rateLimit({
    windowMs: config.rateLimit?.windowMs || 15 * 60 * 1000,
    max: config.rateLimit?.maxRequests || 100,
    standardHeaders: true,
    legacyHeaders: false,
    message: 'Too many requests, please try again later'
});

const app = express();
// Trust proxy when running in containerized environments
app.set('trust proxy', 1);
const PORT = config.server?.port || 3000;

// Middleware
app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            styleSrc: ["'self'", "'unsafe-inline'", 'https://cdnjs.cloudflare.com'],
            scriptSrc: ["'self'", "'unsafe-inline'", 'https://cdn.jsdelivr.net'],
            imgSrc: ["'self'", 'data:', 'https:'],
            connectSrc: ["'self'", 'ws:', 'wss:', 'https://cdn.jsdelivr.net'],
            fontSrc: ["'self'", 'https://cdnjs.cloudflare.com', 'https://r2cdn.perplexity.ai']
        }
    }
}));
app.use(compression());

// Configure CORS with restricted origins
const corsOptions = {
    origin: (origin, callback) => {
        // Allow requests with no origin (like mobile apps, curl requests)
        if (!origin) return callback(null, true);

        if (config.cors.allowedOrigins.includes(origin)) {
            callback(null, true);
        } else {
            logger.warn(`CORS request from unauthorized origin: ${origin}`);
            callback(new Error('CORS policy: Origin not allowed'));
        }
    },
    credentials: config.cors.credentials,
    methods: config.cors.methods,
    allowedHeaders: config.cors.allowedHeaders
};

app.use(cors(corsOptions));
app.use(express.json({ limit: '10mb' }));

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
app.use(timeoutMiddleware());

// Static files with caching headers
app.use(express.static('public', {
    setHeaders: (res, filePath) => {
        const basename = path.basename(filePath);
        const ext = path.extname(filePath).toLowerCase();

        if (basename === 'sw.js') {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
            res.setHeader('Pragma', 'no-cache');
            res.setHeader('Expires', '0');
            return;
        }

        if (basename === 'index.html' || basename === 'admin.html' || ext === '.html') {
            res.setHeader('Cache-Control', 'no-cache, must-revalidate');
            return;
        }

        if (['.css', '.js', '.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp', '.woff', '.woff2', '.ttf', '.eot'].includes(ext)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            return;
        }

        if (ext === '.json') {
            res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=3600');
            return;
        }

        res.setHeader('Cache-Control', 'public, max-age=3600');
    }
}));

// Request logging middleware
app.use((req, res, next) => {
    logger.debug(`${req.method} ${req.url} - IP: ${req.ip} - User-Agent: ${req.get('User-Agent')}`);
    next();
});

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
app.use('/api', apiLimiter, apiRoutes.router); // General API routes (lineup, locations, stats, refresh)
app.use('/api', apiLimiter, monitoringRoutes.router); // Monitoring routes (health, metrics, performance)
app.use('/api/analytics', apiLimiter, analyticsRoutes.router); // Analytics routes
app.use('/api', apiLimiter, adminRoutes.router); // Admin routes (db-stats, cache-stats, clear-cache, pricing-diagnostics)

// Serve the main page
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Admin dashboard
// Middleware to protect admin page
const adminPageAuth = (req, res, next) => {
    const apiKey = req.headers['x-admin-api-key'] || req.query.apiKey;
    const expectedKey = process.env.ADMIN_API_KEY;

    // If no key configured, allow access but log warning
    if (!expectedKey) {
        logger.error('ADMIN_API_KEY not configured - denying access to /admin');
        return res.status(500).json({ error: 'Server configuration error: Admin access not configured' });
    }

    // Check if key matches
    if (!apiKey || apiKey !== expectedKey) {
        logger.warn('Unauthorized admin page access attempt');
        return res.status(401).json({
            error: 'Unauthorized',
            message: 'Set X-Admin-API-Key header or add ?apiKey=your_key to access admin dashboard'
        });
    }

    next();
};

app.get('/admin', adminPageAuth, (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

// Temporary compatibility
app.get(/^\/icon-\d+x\d+\.png$/, (req, res) => {
    res.redirect(302, '/favicon.svg');
});

// Favicon redirect - browsers request .ico by default
app.get('/favicon.ico', (req, res) => {
    res.redirect(302, '/favicon.svg');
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

            // Stop WebSocket service
            if (webSocketService && typeof webSocketService.shutdown === 'function') {
                await webSocketService.shutdown();
                logger.info('WebSocket service stopped');
            }

            // Close database connections
            if (databaseService && typeof databaseService.close === 'function') {
                await databaseService.close();
                logger.info('Database connections closed');
            }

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

    // Initialize WebSocket server
    webSocketService.initialize(server, lineupService);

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
