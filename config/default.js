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
    analytics: {
        enabled: process.env.ANALYTICS_ENABLED !== 'false',
        maxEntries: parseInt(process.env.ANALYTICS_MAX_ENTRIES) || 1000
    },
    logging: {
        level: process.env.LOG_LEVEL || 'info',
        file: process.env.LOG_FILE || 'logs/app.log'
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
        healthCheck: '*/10 * * * *', // Every 10 minutes
        cacheCleanup: process.env.CRON_CACHE_CLEANUP || '0 0 * * *' // Every midnight
    },

    // Magic Numbers
    timeouts: {
        requestTimeout: 60000, // 60 seconds for API requests
        scraperTimeout: 120000, // 2 minutes for scraping
        websocketHeartbeat: 30000, // 30 seconds
        websocketReconnectDelay: 1000 // 1 second
    },

    scraping: {
        maxEmptyDays: 21, // Stop after 21 consecutive days with no shows
        concurrency: 5, // Max parallel date requests
        delayMs: 200, // Delay between requests
        maxDaysAhead: 365, // Look ahead 1 year
        enrichReservationAlmost: process.env.SCRAPE_ENRICH_RES_ALMOST === 'true' // Optional extra request per show
    },

    cache: {
        defaultTTL: 300000, // 5 minutes in milliseconds
        maxEntries: 100, // Max cache entries
        maxCacheSizeMB: 50, // Max cache size in MB
        cleanupInterval: 300000, // 5 minutes cleanup interval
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
        windowMs: 900000, // 15 minutes
        maxRequests: 100, // Max requests per window
        webSocketMaxMessagesPerMinute: 100, // Max WebSocket messages per minute per client
        webSocketMaxConnectionsPerIP: 10 // Max concurrent WebSocket connections per IP
    }
};
