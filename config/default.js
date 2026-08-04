// Default configuration

const DEV_ORIGINS = ['http://localhost:3000', 'http://localhost:8080', 'http://127.0.0.1:3000'];

const DAYS_AHEAD = parseInt(process.env.SCRAPE_DAYS_AHEAD) || 90;

/**
 * Build the refresh tiers, clamped to the configured horizon.
 *
 * Without clamping, a short horizon produces inverted windows — with
 * SCRAPE_DAYS_AHEAD=1 the far tier becomes "days 15-1", which scrapes nothing and
 * logs nonsense. Tiers that fall entirely outside the horizon are dropped.
 *
 * @param {number} horizon - Last day to scrape, as an offset from today
 * @returns {Object} Map of tier name to {startOffset, daysAhead}
 */
function buildTiers(horizon) {
    const bounds = [
        ['near', 0, 3],
        ['mid', 4, 14],
        ['far', 15, horizon]
    ];

    return bounds.reduce((tiers, [name, startOffset, end]) => {
        if (startOffset > horizon) return tiers; // tier lies beyond the horizon
        tiers[name] = { startOffset, daysAhead: Math.min(end, horizon) };
        return tiers;
    }, {});
}

/**
 * Parse the CORS allowlist from an env var, falling back to dev origins when unset.
 * @param {string|undefined} raw - Comma-separated origin list
 * @returns {string[]} Allowed origins (empty array = deny all cross-origin in production)
 */
function parseOrigins(raw) {
    const fromEnv = String(raw || '').split(',').map(s => s.trim()).filter(Boolean);
    if (fromEnv.length > 0) return fromEnv;
    return process.env.NODE_ENV === 'production' ? [] : [...DEV_ORIGINS];
}

module.exports = {
    server: {
        port: process.env.PORT || 3000,
        env: process.env.NODE_ENV || 'development'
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
        // In development, allow localhost; in production, restrict to specific domains.
        // NOTE: check `.length` explicitly — `[].filter(Boolean)` returns `[]`, which is
        // truthy, so a bare `||` fallback here would never fire and would leave the
        // allowlist empty whenever CORS_ALLOWED_ORIGINS is unset.
        allowedOrigins: parseOrigins(process.env.CORS_ALLOWED_ORIGINS),
        credentials: true,
        methods: ['GET', 'POST', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'X-Admin-API-Key']
    },
    cron: {
        // Tiered refresh. The Cellar publishes regular lineups only ~2 days ahead, so
        // re-scraping the full 90-day horizon every 5 minutes is ~95% wasted requests.
        // Offsets are staggered so the three tiers don't fire on the same minute.
        dataRefresh: process.env.CRON_DATA_REFRESH || '*/5 * * * *', // near tier: every 5 minutes
        dataRefreshMid: process.env.CRON_DATA_REFRESH_MID || '7,37 * * * *', // mid tier: twice hourly
        dataRefreshFar: process.env.CRON_DATA_REFRESH_FAR || '23 4,16 * * *', // far tier: twice daily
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
        delayMs: 200, // Delay between requests
        daysAhead: DAYS_AHEAD, // Full horizon
        maxDaysAhead: 365, // Look ahead 1 year
        enrichReservationAlmost: process.env.SCRAPE_ENRICH_RES_ALMOST === 'true', // Optional extra request per show

        // Refresh tiers, as day offsets from today (inclusive on both ends).
        // Near covers the window where lineups and availability actually move; far is
        // mostly recurring titled specials that the reservations API knows about early.
        tiers: buildTiers(DAYS_AHEAD)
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
        maxRequests: 100 // Max requests per window
    }
};
