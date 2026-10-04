const { parseBoolean, parseInteger, parseOrigins, parseSecrets } = require('./env');

const nodeEnvironment = process.env.NODE_ENV || 'development';
const developmentOrigins = [
    'http://localhost:3000',
    'http://localhost:8080',
    'http://127.0.0.1:3000'
];
const cacheTimeSeconds = parseInteger('CACHE_TIME_SECONDS', 300, { min: 1 });
const corsAllowedOrigins = parseOrigins(
    'CORS_ALLOWED_ORIGINS',
    nodeEnvironment === 'production' ? [] : developmentOrigins
);
const sessionSecrets = parseSecrets('SESSION_SECRETS');
const adminAllowedOrigins = parseOrigins(
    'ADMIN_ALLOWED_ORIGINS',
    corsAllowedOrigins
);

// Default configuration
module.exports = {
    server: {
        port: parseInteger('PORT', 3000, { min: 1, max: 65535 }),
        env: nodeEnvironment
    },
    api: {
        baseUrl: process.env.API_BASE_URL || 'https://www.comedycellar.com',
        timeout: parseInteger('API_TIMEOUT', 10000, { min: 1 }),
        retryAttempts: parseInteger('API_RETRY_ATTEMPTS', 3, { min: 0 }),
        retryDelay: 2000
    },
    analytics: {
        enabled: parseBoolean('ANALYTICS_ENABLED', true),
        maxEntries: parseInteger('ANALYTICS_MAX_ENTRIES', 1000, { min: 1 })
    },
    logging: {
        level: process.env.LOG_LEVEL || 'info',
        file: process.env.LOG_FILE || 'logs/app.log'
    },

    cors: {
        // Allowed origins for CORS requests
        // In development, allow localhost; in production, restrict to specific domains
        // Admin origins must pass global CORS before the route-level origin check.
        allowedOrigins: [...new Set([...corsAllowedOrigins, ...adminAllowedOrigins])],
        credentials: true,
        methods: ['GET', 'POST', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'X-Admin-API-Key', 'X-CSRF-Token']
    },
    session: {
        cookieName: '__Host-cc_admin',
        secrets: sessionSecrets,
        maxAgeMs: parseInteger('SESSION_MAX_AGE_MS', 20 * 60 * 1000, {
            min: 15 * 60 * 1000,
            max: 30 * 60 * 1000
        }),
        cleanupIntervalMs: parseInteger('SESSION_CLEANUP_INTERVAL_MS', 5 * 60 * 1000, { min: 60000 }),
        allowedOrigins: adminAllowedOrigins
    },
    cron: {
        dataRefresh: process.env.CRON_DATA_REFRESH || '*/5 * * * *', // Every 5 minutes
        healthCheck: '*/10 * * * *', // Every 10 minutes
        cacheCleanup: process.env.CRON_CACHE_CLEANUP || '0 0 * * *' // Every midnight
    },

    // Magic Numbers
    timeouts: {
        requestTimeout: 60000, // 60 seconds for API requests
        scraperTimeout: 120000 // 2 minutes for scraping
    },

    scraping: {
        maxEmptyDays: 21, // Stop after 21 consecutive days with no shows
        concurrency: 5, // Max parallel date requests
        daysAhead: parseInteger('SCRAPE_DAYS_AHEAD', 30, { min: 1, max: 365 }),
        delayMs: parseInteger('SCRAPE_DELAY_MS', 100, { min: 50 }), // Delay between requests
        maxDaysAhead: 365, // Look ahead 1 year
        // A user request only triggers a refresh when data is older than this (the cron
        // scheduler is the primary refresher; this is just a safety net if it stalls)
        staleRefreshSeconds: parseInteger('STALE_REFRESH_SECONDS', 1800, { min: 60 }),
        enrichReservationAlmost: parseBoolean('SCRAPE_ENRICH_RES_ALMOST', false) // Optional extra request per show
    },

    cache: {
        timeSeconds: cacheTimeSeconds,
        defaultTTL: cacheTimeSeconds * 1000,
        maxEntries: parseInteger('CACHE_MAX_SIZE', 1000, { min: 1 }), // Max cache entries
        maxCacheSizeMB: 50, // Max cache size in MB
        cleanupInterval: cacheTimeSeconds * 1000,
        memoryCache: true
    },

    frontend: {
        serviceWorkerCheckInterval: 3600000, // 60 * 60 * 1000 (1 hour)
        flashHighlightDelay: 100, // Flash highlight delay
        removeFlashDelay: 1600, // Remove flash class delay
        removeNoShowsDelay: 1500, // "no shows" button hide delay
        touchResetDelay: 500, // Touch device reset delay
        updateLastUpdatedInterval: 30000 // Last updated display refresh
    },

    rateLimit: {
        windowMs: parseInteger('RATE_LIMIT_WINDOW_MS', 900000, { min: 1 }),
        maxRequests: parseInteger('RATE_LIMIT_MAX_REQUESTS', 100, { min: 1 })
    }
};
