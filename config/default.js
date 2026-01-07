// Default configuration
module.exports = {
    server: {
        port: process.env.PORT || 3000,
        env: process.env.NODE_ENV || 'development'
    },
    websocket: {
        port: process.env.WEBSOCKET_PORT || 8080,
        heartbeatInterval: 30000,
        reconnectDelay: 1000,
        maxReconnectAttempts: 5
    },
    api: {
        baseUrl: process.env.API_BASE_URL || 'https://www.comedycellar.com',
        timeout: parseInt(process.env.API_TIMEOUT) || 10000,
        retryAttempts: parseInt(process.env.API_RETRY_ATTEMPTS) || 3,
        retryDelay: 2000
    },
    cache: {
        timeSeconds: parseInt(process.env.CACHE_TIME_SECONDS) || 300,
        maxSize: parseInt(process.env.CACHE_MAX_SIZE) || 1000
    },
    analytics: {
        enabled: process.env.ANALYTICS_ENABLED !== 'false',
        maxEntries: parseInt(process.env.ANALYTICS_MAX_ENTRIES) || 1000
    },
    logging: {
        level: process.env.LOG_LEVEL || 'info',
        file: process.env.LOG_FILE || 'logs/app.log'
    },
    scraping: {
        // Extend horizon so we capture far future dates (e.g. Jan 2026)
        // Hardcode to 365 to override any stale .env setting (like 30 or 90)
        daysAhead: 365,
        delayMs: parseInt(process.env.SCRAPE_DELAY_MS) || 200,
        concurrency: parseInt(process.env.SCRAPE_CONCURRENCY) || 2,
        // Optional extra request per show to confirm "Almost sold out"
        // Disabled by default to speed up refreshes and avoid false positives.
        enrichReservationAlmost: process.env.SCRAPE_ENRICH_RES_ALMOST === 'true'
    },
    rateLimit: {
        windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS) || 900000, // 15 minutes
        maxRequests: parseInt(process.env.RATE_LIMIT_MAX_REQUESTS) || 100
    },
    cors: {
        // Allowed origins for CORS requests
        // In development, allow localhost; in production, restrict to specific domains
        allowedOrigins: (process.env.CORS_ALLOWED_ORIGINS || '').split(',').filter(Boolean) ||
            (process.env.NODE_ENV === 'production'
                ? []
                : ['http://localhost:3000', 'http://localhost:8080', 'http://127.0.0.1:3000']),
        credentials: true,
        methods: ['GET', 'POST', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'X-Admin-API-Key']
    },
    cron: {
        dataRefresh: process.env.CRON_DATA_REFRESH || '*/5 * * * *', // Every 5 minutes
        cacheCleanup: process.env.CRON_CACHE_CLEANUP || '0 0 * * *' // Every midnight
    }
};
