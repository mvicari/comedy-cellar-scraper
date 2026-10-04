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

const scrapeDaysAhead = parseInteger('SCRAPE_DAYS_AHEAD', 30, { min: 1, max: 365 });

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

module.exports = {
    server: {
        port: parseInteger('PORT', 3000, { min: 1, max: 65535 }),
        env: nodeEnvironment
    },
    api: {
        baseUrl: process.env.API_BASE_URL || 'https://www.comedycellar.com',
        timeout: parseInteger('API_TIMEOUT', 10000, { min: 1 }),
        retryAttempts: parseInteger('API_RETRY_ATTEMPTS', 1, { min: 0 }),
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
        // Tiered refresh. The Cellar publishes regular lineups only ~2 days ahead, so
        // re-scraping the full 90-day horizon every 5 minutes is ~95% wasted requests.
        // Offsets are staggered so the three tiers don't fire on the same minute.
        dataRefresh: process.env.CRON_DATA_REFRESH || '*/5 * * * *', // near tier: every 5 minutes
        dataRefreshMid: process.env.CRON_DATA_REFRESH_MID || '7 */2 * * *', // mid tier: every 2 hours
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
        daysAhead: scrapeDaysAhead, // Full horizon
        // Minimum gap between any two requests to comedycellar.com (enforced in lib/cellarHttp)
        minGapMs: parseInteger('SCRAPE_MIN_GAP_MS', 1000, { min: 250 }),
        maxDaysAhead: 365, // Look ahead 1 year
        // A user request only triggers a refresh when data is older than this (the cron
        // scheduler is the primary refresher; this is just a safety net if it stalls)
        staleRefreshSeconds: parseInteger('STALE_REFRESH_SECONDS', 1800, { min: 60 }),
        enrichReservationAlmost: parseBoolean('SCRAPE_ENRICH_RES_ALMOST', false), // Optional extra request per show

        // Refresh tiers, as day offsets from today (inclusive on both ends).
        // Near covers the window where lineups and availability actually move; far is
        // mostly recurring titled specials that the reservations API knows about early.
        tiers: buildTiers(scrapeDaysAhead)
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
