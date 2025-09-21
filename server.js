// Load environment variables
require('dotenv').config();

const express = require('express');
const cors = require('cors');
const cron = require('node-cron');
const path = require('path');
const compression = require('compression');
const helmet = require('helmet');
const WebSocket = require('ws');
const rateLimit = require('express-rate-limit');

// Custom modules
const ComprehensiveComedyCellarScraper = require('./comprehensive-scraper');
const ComedyCellarAPIClient = require('./lib/ComedyCellarAPIClient');
const AnalyticsStore = require('./lib/AnalyticsStore');
const DatabaseService = require('./services/DatabaseService');
const { initializeDatabase } = require('./db/config');
const logger = require('./utils/logger').child('Server');
const config = require('./config/default');

// Initialize services
const comedyCellarAPI = new ComedyCellarAPIClient();
const analyticsStore = new AnalyticsStore();
const databaseService = new DatabaseService();
const CacheService = require('./services/CacheService');
const ValidationService = require('./services/ValidationService');
const MonitoringService = require('./services/MonitoringService');

const cacheService = new CacheService();
const validationService = new ValidationService();
const monitoringService = new MonitoringService();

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
    windowMs: config.rateLimit.windowMs,
    max: config.rateLimit.maxRequests,
    standardHeaders: true,
    legacyHeaders: false,
    message: 'Too many requests, please try again later'
});

const app = express();
// Trust proxy when running in containerized environments
app.set('trust proxy', 1);
const PORT = config.server.port;

// Middleware
app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            styleSrc: ["'self'", "'unsafe-inline'", 'https://cdnjs.cloudflare.com'],
            scriptSrc: ["'self'", "'unsafe-inline'", 'https://cdn.jsdelivr.net'],
            imgSrc: ["'self'", 'data:', 'https:'],
            connectSrc: ["'self'", 'ws:', 'wss:'],
            fontSrc: ["'self'", 'https://cdnjs.cloudflare.com']
        }
    }
}));
app.use(compression());
app.use(cors());
app.use(express.json({ limit: '10mb' }));
// Normalize Permissions-Policy to avoid unrecognized features injected upstream
app.use((req, res, next) => {
    try {
        res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
    } catch (_) {}
    next();
});
app.use(express.static('public', {
    setHeaders: (res, filePath) => {
        const basename = path.basename(filePath);
        if (basename === 'sw.js') {
            // Ensure service worker is never cached
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
            res.setHeader('Pragma', 'no-cache');
            res.setHeader('Expires', '0');
        }
        if (basename === 'index.html') {
            // Ensure HTML is fetched fresh to detect new deploys
            res.setHeader('Cache-Control', 'no-store');
        }
    }
}));

// Request logging middleware
app.use((req, res, next) => {
    logger.debug(`${req.method} ${req.url} - IP: ${req.ip} - User-Agent: ${req.get('User-Agent')}`);
    next();
});

// Monitoring middleware for request tracking
app.use(monitoringService.middleware());

// In-memory cache for lineup data
const lineupCache = {
    data: null,
    lastUpdated: null,
    cacheTimeSeconds: config.cache.timeSeconds || 300, // Using config value with fallback
    pricingData: {
        lastUpdated: null,
        sources: new Map(), // Track pricing data by source and timestamp
        inconsistencies: [] // Track pricing inconsistencies between sources
    }
};
// Toggle API enrichment to reduce request load if needed
const ENABLE_API_ENRICH = process.env.API_ENRICH !== 'false';
// WebSocket server - will be attached to the HTTP server
let wss;
const connectedClients = new Set();

// Handle WebSocket messages
function handleWebSocketMessage(ws, data) {
    const { type } = data;

    switch (type) {
    case 'ping':
        ws.send(JSON.stringify({ type: 'pong' }));
        break;
    case 'subscribe':
        // Handle subscription logic
        break;
    case 'unsubscribe':
        // Handle unsubscription logic
        break;
    case 'request_lineup':
        if (lineupCache.data) {
            ws.send(JSON.stringify({
                type: 'lineup_update',
                payload: lineupCache.data
            }));
        }
        break;
    }
}

// Broadcast to all connected clients
function broadcastToClients(type, payload) {
    const message = JSON.stringify({ type, payload });
    connectedClients.forEach(client => {
        if (client.readyState === WebSocket.OPEN) {
            client.send(message);
        }
    });
}

// Comedy Cellar locations - NYC only (matching website names)
const locations = {
    macdougal: 'Comedy Cellar (MacDougal St)',
    fatblackpussycat: 'Fat Black Pussy Cat',
    villageunderground: 'Village Underground'
};

// Function to scrape lineup data from Comedy Cellar API
async function scrapeLineupData() {
    try {
        logger.info(`Scraping Comedy Cellar shows for next ${config.scraping.daysAhead} days...`);

        const scraper = new ComprehensiveComedyCellarScraper();
        const data = await scraper.scrapeAllUpcomingShows(config.scraping.daysAhead);

        if (data && data.shows && data.shows.length > 0) {
            logger.info(`Found ${data.shows.length} shows across ${Object.keys(data.venues || {}).length} cities`);
            return data;
        }

        logger.warn('No data available from scraper');
        return null;
    } catch (error) {
        logger.error('Error scraping lineup data:', error);
        return null;
    }
}

// Function to fetch API data for all dates with shows
async function fetchAPIDataForAllDates(webData) {
    try {
        if (!webData || !webData.shows || webData.shows.length === 0) {
            logger.warn('No web data available for API enhancement');
            return null;
        }

        // Extract all unique dates from web data
        const uniqueDates = [...new Set(webData.shows.map(show => show.date))].sort();
        logger.debug(`Found ${uniqueDates.length} unique dates to fetch API data for`);

        // Fetch API data for all dates in parallel (with rate limiting)
        const apiDataPromises = uniqueDates.map(async (date, index) => {
            // Add delay between requests to respect rate limits
            if (index > 0) {
                await new Promise(resolve => setTimeout(resolve, 2000)); // 2 second delay
            }

            try {
                logger.debug(`Fetching API data for date: ${date} (${index + 1}/${uniqueDates.length})`);
                const dateData = await comedyCellarAPI.getShowsForDate(date);
                return dateData;
            } catch (error) {
                logger.warn(`Failed to fetch API data for ${date}:`, error.message);
                return null;
            }
        });

        // Wait for all API requests to complete
        const apiResults = await Promise.all(apiDataPromises);

        // Combine all successful API results
        const allApiShows = [];
        let successCount = 0;

        apiResults.forEach((result, index) => {
            if (result && result.shows && result.shows.length > 0) {
                allApiShows.push(...result.shows);
                successCount++;
                logger.debug(`Successfully fetched ${result.shows.length} shows for ${uniqueDates[index]}`);
            } else {
                logger.debug(`No API data for ${uniqueDates[index]}`);
            }
        });

        logger.info(`API data fetch complete: ${successCount}/${uniqueDates.length} dates successful, ${allApiShows.length} total API shows`);

        if (allApiShows.length > 0) {
            return {
                shows: allApiShows,
                lastUpdated: new Date().toISOString()
            };
        }

        return null;
    } catch (error) {
        logger.error('Error fetching API data for all dates:', error);
        return null;
    }
}

// Function to track pricing data from different sources
function trackPricingData(show, source) {
    const now = new Date().toISOString();
    const pricingKey = `${show.date}_${show.time}_${show.venue}`;

    lineupCache.pricingData.sources.set(pricingKey, {
        source,
        cover: show.cover,
        coverPrice: show.coverPrice,
        timestamp: now,
        showId: show.id || show.timestamp
    });

    logger.debug(`Pricing tracked: ${pricingKey} - $${show.cover} from ${source}`);
}

// Function to detect pricing inconsistencies between sources
function detectPricingInconsistencies(apiData, webData) {
    const inconsistencies = [];

    if (!apiData || !webData) return inconsistencies;

    const apiShowsMap = new Map();
    const webShowsMap = new Map();

    // Create maps for quick lookup
    apiData.shows.forEach(show => {
        const key = `${show.date}_${show.time}_${show.venue}`;
        apiShowsMap.set(key, show);
    });

    webData.shows.forEach(show => {
        const key = `${show.date}_${show.time}_${show.venue}`;
        webShowsMap.set(key, show);
    });

    // Check for inconsistencies
    for (const [key, apiShow] of apiShowsMap) {
        const webShow = webShowsMap.get(key);
        if (webShow && apiShow.cover !== webShow.cover && apiShow.cover && webShow.cover) {
            inconsistencies.push({
                key,
                apiPrice: apiShow.cover,
                webPrice: webShow.cover,
                difference: Math.abs(apiShow.cover - webShow.cover),
                timestamp: new Date().toISOString()
            });
            logger.warn(`Pricing inconsistency detected: ${key} - API: $${apiShow.cover}, Web: $${webShow.cover}`);
        }
    }

    lineupCache.pricingData.inconsistencies = inconsistencies;
    return inconsistencies;
}

// Function to check if pricing data is stale
function isPricingDataStale() {
    if (!lineupCache.pricingData.lastUpdated) return true;

    const pricingAge = (new Date() - new Date(lineupCache.pricingData.lastUpdated)) / 1000;
    const staleThreshold = 600; // 10 minutes

    return pricingAge > staleThreshold;
}

// Function to clear stale pricing data
function clearStalePricingData() {
    const now = new Date();
    const staleThreshold = 600; // 10 minutes

    for (const [key, data] of lineupCache.pricingData.sources) {
        const age = (now - new Date(data.timestamp)) / 1000;
        if (age > staleThreshold) {
            lineupCache.pricingData.sources.delete(key);
            logger.debug(`Cleared stale pricing data: ${key}`);
        }
    }

    lineupCache.pricingData.lastUpdated = now.toISOString();
    logger.info('Stale pricing data cleared');
}

// Function to merge API data with web scraped data
function mergeAPIDataWithWebData(apiData, webData) {
    try {
        logger.info('Merging API data with web scraped data...');

        if (!apiData || !apiData.shows || !webData || !webData.shows) {
            logger.warn('Missing data for merge, returning web data');
            return webData;
        }

        const mergedShows = [...webData.shows];
        const apiShows = apiData.shows;

        // Create a map of web shows by date and time for quick lookup
        const webShowMap = new Map();
        mergedShows.forEach(show => {
            const key = `${show.date}_${show.time}`;
            webShowMap.set(key, show);
        });

        // Merge API data into web shows (only merge, don't add new shows)
        let mergedCount = 0;
        apiShows.forEach(apiShow => {
            const key = `${apiShow.date}_${apiShow.time}`;
            const webShow = webShowMap.get(key);

            if (webShow) {
                // Track pricing data before merging
                if (webShow.cover) {
                    trackPricingData(webShow, 'web_scraping');
                }
                if (apiShow.cover) {
                    trackPricingData(apiShow, 'api');
                }

                // Prioritize API data as the primary source (reverted to original logic)
                // API data overwrites web data for all fields including pricing
                webShow.cover = apiShow.cover;
                webShow.coverPrice = apiShow.coverPrice;
                webShow.available = apiShow.available;
                webShow.max = apiShow.max;
                webShow.soldout = apiShow.soldout;
                webShow.forwardUrl = apiShow.forwardUrl || webShow.forwardUrl;
                webShow.note = apiShow.note;
                webShow.roomId = apiShow.roomId;
                webShow.dataSource = 'api';
                webShow.lastUpdated = apiShow.lastUpdated;

                // Merge special show information from API
                if (apiShow.isSpecialShow) {
                    webShow.isSpecialShow = apiShow.isSpecialShow;
                    webShow.showTitle = apiShow.showTitle;
                    webShow.showDescription = apiShow.showDescription;
                }

                // Track final merged pricing
                if (webShow.cover) {
                    trackPricingData(webShow, 'merged');
                }

                mergedCount++;
            }
            // Don't add new API shows that don't exist in web data
            // This prevents stale/incorrect API data from appearing
        });

        logger.info(`Successfully merged ${mergedCount} API shows with web data`);

        return {
            ...webData,
            shows: mergedShows,
            lastUpdated: new Date().toISOString()
        };
    } catch (error) {
        logger.error('Error merging API data:', error);
        return webData; // Return web data as fallback
    }
}
// API Routes
app.get('/api/stats', apiLimiter, (req, res) => {
    res.json({
        apiStats: comedyCellarAPI.apiStats,
        sessionInfo: comedyCellarAPI.getSessionInfo(),
        rateLimiter: {
            adaptiveDelay: Math.round(comedyCellarAPI.rateLimiter.adaptiveDelay),
            minDelay: comedyCellarAPI.rateLimiter.minDelayBetweenRequests,
            maxDelay: comedyCellarAPI.rateLimiter.maxDelay,
            lastRequestTime: comedyCellarAPI.rateLimiter.lastRequestTime
                ? new Date(comedyCellarAPI.rateLimiter.lastRequestTime).toISOString()
                : null
        },
        circuitBreaker: comedyCellarAPI.getCircuitBreakerInfo(),
        fallbackOptimizer: comedyCellarAPI.getFallbackOptimizerInfo(),
        cacheStats: {
            lastUpdated: lineupCache.lastUpdated,
            cacheAge: lineupCache.lastUpdated
                ? Math.round((new Date() - new Date(lineupCache.lastUpdated)) / 1000)
                : null,
            totalShows: lineupCache.data ? lineupCache.data.shows.length : 0
        },
        pricingStats: {
            totalTrackedPrices: lineupCache.pricingData.sources.size,
            pricingDataAge: lineupCache.pricingData.lastUpdated
                ? Math.round((new Date() - new Date(lineupCache.pricingData.lastUpdated)) / 1000)
                : null,
            inconsistenciesCount: lineupCache.pricingData.inconsistencies.length,
            isPricingStale: isPricingDataStale(),
            sourcesSummary: (() => {
                const summary = {};
                for (const [key, data] of lineupCache.pricingData.sources) {
                    const source = data.source;
                    summary[source] = (summary[source] || 0) + 1;
                }
                return summary;
            })()
        },
        timestamp: new Date().toISOString()
    });
});

app.get('/api/lineup', async (req, res) => {
    try {
        const { date, location } = req.query;

        // Check if cache is still valid
        const now = new Date();
        const cacheAge = lineupCache.lastUpdated
            ? (now - new Date(lineupCache.lastUpdated)) / 1000
            : Infinity;

        if (!lineupCache.data || cacheAge > lineupCache.cacheTimeSeconds) {
            logger.info('Cache expired or empty, fetching new data...');

            // Always get web scraped data first for comprehensive coverage
            logger.info('Fetching comprehensive data via web scraping...');
            const webData = await scrapeLineupData();

            // Fetch API data for ALL dates that have shows (optional)
            let apiData = null;
            if (ENABLE_API_ENRICH && webData && webData.shows && webData.shows.length > 0) {
                logger.info('Fetching API data for ALL dates with shows...');
                apiData = await fetchAPIDataForAllDates(webData);
            }

            // Detect pricing inconsistencies before merging
            if (apiData && webData) {
                const inconsistencies = detectPricingInconsistencies(apiData, webData);
                if (inconsistencies.length > 0) {
                    logger.warn(`Found ${inconsistencies.length} pricing inconsistencies`);
                }
            }

            // Merge API data with web scraped data
            let mergedData = webData;
            if (apiData && webData) {
                logger.info('Merging API data with web scraped data...');
                mergedData = mergeAPIDataWithWebData(apiData, webData);
            } else if (apiData && !webData) {
                logger.info('Using API data only (web scraping failed)');
                mergedData = apiData;
            } else if (!apiData && webData) {
                logger.info('Using web scraped data only (API failed)');
                mergedData = webData;
            }

            if (mergedData) {
                lineupCache.data = mergedData;
                lineupCache.lastUpdated = now.toISOString();

                // Broadcast update to WebSocket clients
                broadcastToClients('lineup_update', mergedData);
            }
        }

        if (!lineupCache.data) {
            return res.json({
                shows: [],
                locations,
                lastUpdated: new Date().toISOString(),
                totalShows: 0,
                error: 'Unable to fetch real Comedy Cellar data - please try again later'
            });
        }

        let filteredShows = lineupCache.data.shows || [];

        // Filter out shows without comedians (empty time slots)
        filteredShows = filteredShows.filter(show => {
            // Keep shows that have comedians OR are special shows with titles OR have valid notes
            const hasComedians = show.comedians && show.comedians.length > 0;
            const isSpecialShowWithTitle = show.isSpecialShow && show.showTitle;
            const hasValidNote = show.note && show.note.trim().length > 0;

            // Keep shows that have any of these criteria:
            // 1. Has comedians (regular shows)
            // 2. Is a special show with a title (like "Work In Progress Show")
            // 3. Has a valid note (like special show messages)
            return hasComedians || isSpecialShowWithTitle || hasValidNote;
        });

        // Filter by date if provided
        if (date) {
            filteredShows = filteredShows.filter(show =>
                // Use displayDate for filtering to match how shows are grouped/displayed
                (show.displayDate || show.date) === date || (show.displayDate || show.date).startsWith(date)
            );
        }

        // Filter by location if provided
        if (location) {
            filteredShows = filteredShows.filter(show =>
                show.venue === location ||
                show.location.toLowerCase().includes(location.toLowerCase()) ||
                show.city === location ||
                show.cityCode === location
            );
        }

        res.json({
            shows: filteredShows,
            locations,
            lastUpdated: lineupCache.lastUpdated,
            totalShows: filteredShows.length
        });
    } catch (error) {
        logger.error('Error in /api/lineup:', error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

app.get('/api/locations', (req, res) => {
    res.json(locations);
});

// Database statistics endpoint
app.get('/api/db-stats', apiLimiter, async (req, res) => {
    try {
        const stats = await databaseService.getStats();
        const { getInfo } = require('./db/config').dbUtils;
        const dbInfo = getInfo();
        
        res.json({
            ...stats,
            database: {
                size: dbInfo.size,
                path: dbInfo.path,
                pageSize: dbInfo.pageSize,
                pageCount: dbInfo.pageCount,
                journalMode: dbInfo.journalMode
            },
            timestamp: new Date().toISOString()
        });
    } catch (error) {
        logger.error('Error getting database stats:', error);
        res.status(500).json({ error: 'Failed to retrieve database statistics' });
    }
});

// Diagnostic endpoint for pricing data
app.get('/api/pricing-diagnostics', apiLimiter, (req, res) => {
    try {
        const pricingData = lineupCache.pricingData;
        const now = new Date();

        // Calculate pricing data age
        const pricingAge = pricingData.lastUpdated
            ? (now - new Date(pricingData.lastUpdated)) / 1000
            : null;

        // Check for stale pricing data
        const stalePricing = isPricingDataStale();

        // Get pricing sources summary
        const sourcesSummary = {};
        for (const [key, data] of pricingData.sources) {
            const source = data.source;
            if (!sourcesSummary[source]) {
                sourcesSummary[source] = 0;
            }
            sourcesSummary[source]++;
        }

        // Get recent inconsistencies
        const recentInconsistencies = pricingData.inconsistencies
            .filter(inc => {
                const age = (now - new Date(inc.timestamp)) / 1000;
                return age < 3600; // Last hour
            })
            .slice(0, 10); // Top 10

        res.json({
            pricingDataAge: pricingAge ? Math.round(pricingAge) : null,
            isStale: stalePricing,
            totalTrackedPrices: pricingData.sources.size,
            sourcesSummary,
            recentInconsistencies,
            inconsistenciesCount: pricingData.inconsistencies.length,
            lastUpdated: pricingData.lastUpdated,
            timestamp: now.toISOString()
        });
    } catch (error) {
        logger.error('Error in /api/pricing-diagnostics:', error);
        res.status(500).json({ error: 'Failed to retrieve pricing diagnostics' });
    }
});

// Manual cache refresh endpoint (admin only)
app.post('/api/refresh-cache', apiLimiter, async (req, res) => {
    try {
        logger.info('Manual cache refresh requested');

        // Clear stale pricing data
        clearStalePricingData();

        // Force refresh lineup data
        const webData = await scrapeLineupData();

        let apiData = null;
        if (ENABLE_API_ENRICH && webData && webData.shows && webData.shows.length > 0) {
            logger.info('Manual refresh: Fetching API data for ALL dates with shows...');
            apiData = await fetchAPIDataForAllDates(webData);
        }

        // Detect pricing inconsistencies
        if (apiData && webData) {
            const inconsistencies = detectPricingInconsistencies(apiData, webData);
            if (inconsistencies.length > 0) {
                logger.warn(`Manual refresh found ${inconsistencies.length} pricing inconsistencies`);
            }
        }

        // Merge data
        let finalData = webData;
        if (apiData && webData) {
            finalData = mergeAPIDataWithWebData(apiData, webData);
        } else if (apiData && !webData) {
            finalData = apiData;
        }

        if (finalData) {
            lineupCache.data = finalData;
            lineupCache.lastUpdated = new Date().toISOString();
            logger.info('Manual cache refresh completed successfully');

            // Broadcast update to WebSocket clients
            broadcastToClients('lineup_update', finalData);

            res.json({
                success: true,
                message: 'Cache refreshed successfully',
                totalShows: finalData.shows.length,
                lastUpdated: lineupCache.lastUpdated
            });
        } else {
            res.status(500).json({
                success: false,
                error: 'Failed to refresh cache - no data available'
            });
        }
    } catch (error) {
        logger.error('Error in /api/refresh-cache:', error);
        res.status(500).json({ error: 'Failed to refresh cache' });
    }
});

// Analytics endpoint with rate limiting
app.post('/api/analytics', apiLimiter, async (req, res) => {
    try {
        const { sessionId, events } = req.body;

        // Store analytics data in persistent storage
        await analyticsStore.store(sessionId, events);

        logger.debug(`Received ${events.length} analytics events from ${sessionId}`);

        res.json({ success: true, received: events.length });
    } catch (error) {
        logger.error('Error in /api/analytics:', error);
        res.status(500).json({ error: 'Failed to store analytics' });
    }
});

// Get analytics data (admin endpoint)
app.get('/api/analytics', apiLimiter, async (req, res) => {
    try {
        const { limit = 100, event, sessionId, startTime, endTime } = req.query;

        const options = {
            limit: parseInt(limit),
            event,
            sessionId,
            startTime: startTime ? parseInt(startTime) : undefined,
            endTime: endTime ? parseInt(endTime) : undefined
        };

        // Query from persistent storage
        const results = await analyticsStore.query(options);
        const stats = await analyticsStore.getStats();

        logger.debug(`Analytics query returned ${results.length} results`);

        res.json({
            data: results,
            stats,
            queryOptions: options
        });
    } catch (error) {
        logger.error('Error in /api/analytics GET:', error);
        res.status(500).json({ error: 'Failed to retrieve analytics' });
    }
});

// Health check endpoint
app.get('/api/health', async (req, res) => {
    try {
        const health = await monitoringService.getHealthCheck();
        const statusCode = health.status === 'healthy' ? 200 : 
                          health.status === 'degraded' ? 207 : 503;
        res.status(statusCode).json(health);
    } catch (error) {
        logger.error('Error in health check:', error);
        res.status(503).json({
            status: 'unhealthy',
            error: error.message,
            timestamp: new Date().toISOString()
        });
    }
});

// System metrics endpoint
app.get('/api/metrics', apiLimiter, (req, res) => {
    try {
        const metrics = monitoringService.getMetrics();
        res.json(metrics);
    } catch (error) {
        logger.error('Error getting metrics:', error);
        res.status(500).json({ error: 'Failed to retrieve metrics' });
    }
});

// Performance statistics endpoint
app.get('/api/performance', apiLimiter, (req, res) => {
    try {
        const performance = monitoringService.getPerformanceStats();
        res.json(performance);
    } catch (error) {
        logger.error('Error getting performance stats:', error);
        res.status(500).json({ error: 'Failed to retrieve performance statistics' });
    }
});

// Cache statistics endpoint
app.get('/api/cache-stats', apiLimiter, (req, res) => {
    try {
        const cacheStats = cacheService.getStats();
        res.json(cacheStats);
    } catch (error) {
        logger.error('Error getting cache stats:', error);
        res.status(500).json({ error: 'Failed to retrieve cache statistics' });
    }
});

// Clear cache endpoint (admin)
app.post('/api/clear-cache', apiLimiter, async (req, res) => {
    try {
        const cleared = await cacheService.clearExpired();
        res.json({
            success: true,
            message: 'Expired cache cleared',
            cleared
        });
    } catch (error) {
        logger.error('Error clearing cache:', error);
        res.status(500).json({ error: 'Failed to clear cache' });
    }
});

// Serve the main page
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Admin dashboard
app.get('/admin', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'admin.html'));
});

// Temporary compatibility: redirect legacy PNG icon paths to SVG to avoid 404s
app.get(/^\/icon-\d+x\d+\.png$/, (req, res) => {
    res.redirect(302, '/favicon.svg');
});
// Schedule data refresh using config cache time
const cronSchedule = `*/${Math.floor(config.cache.timeSeconds / 60)} * * * *`;
logger.info(`Setting up cron job to refresh data every ${Math.floor(config.cache.timeSeconds / 60)} minutes`);

cron.schedule(cronSchedule, async () => {
    logger.info('Scheduled data refresh...');

    // Clear stale pricing data before refresh
    clearStalePricingData();

    // Get web scraped data for comprehensive coverage
    const webData = await scrapeLineupData();

    // Fetch API data for ALL dates that have shows (optional)
    let apiData = null;
    if (ENABLE_API_ENRICH && webData && webData.shows && webData.shows.length > 0) {
        logger.info('Scheduled refresh: Fetching API data for ALL dates with shows...');
        apiData = await fetchAPIDataForAllDates(webData);
    }

    // Detect pricing inconsistencies before merging
    if (apiData && webData) {
        const inconsistencies = detectPricingInconsistencies(apiData, webData);
        if (inconsistencies.length > 0) {
            logger.warn(`Scheduled refresh found ${inconsistencies.length} pricing inconsistencies`);
        }
    }

    // Merge data if both sources available
    let finalData = webData;
    if (apiData && webData) {
        finalData = mergeAPIDataWithWebData(apiData, webData);
    } else if (apiData && !webData) {
        finalData = apiData;
    }

    if (finalData) {
        lineupCache.data = finalData;
        lineupCache.lastUpdated = new Date().toISOString();
        logger.info('Data refreshed successfully');

        // Broadcast update to WebSocket clients
        broadcastToClients('lineup_update', finalData);
    }
});

// Start server
const server = app.listen(PORT, () => {
    logger.info(`Comedy Cellar Scraper running on http://localhost:${PORT}`);
    logger.info('Initial data fetch starting...');

    // Initialize WebSocket server on the same port
    wss = new WebSocket.Server({ server });
    logger.info(`WebSocket server running on port ${PORT}`);

    // Set up WebSocket connection handling
    wss.on('connection', (ws) => {
        logger.debug('WebSocket client connected');
        connectedClients.add(ws);
        
        // Update connection count in monitoring
        monitoringService.trackWebSocketConnections(connectedClients.size);

        ws.on('message', (message) => {
            try {
                const data = JSON.parse(message);
                handleWebSocketMessage(ws, data);
            } catch (error) {
                logger.error('WebSocket message error:', error);
            }
        });

        ws.on('close', () => {
            logger.debug('WebSocket client disconnected');
            connectedClients.delete(ws);
            
            // Update connection count in monitoring
            monitoringService.trackWebSocketConnections(connectedClients.size);
        });

        ws.on('error', (error) => {
            logger.error('WebSocket error:', error);
            connectedClients.delete(ws);
        });

        // Send initial lineup data
        if (lineupCache.data) {
            ws.send(JSON.stringify({
                type: 'lineup_update',
                payload: lineupCache.data
            }));
        }
    });

    // Initial data fetch with comprehensive API integration
    (async () => {
        try {
            // Get web scraped data for comprehensive coverage
            const webData = await scrapeLineupData();

            // Fetch API data for ALL dates that have shows (optional)
            let apiData = null;
            if (ENABLE_API_ENRICH && webData && webData.shows && webData.shows.length > 0) {
                logger.info('Initial fetch: Getting API data for ALL dates with shows...');
                apiData = await fetchAPIDataForAllDates(webData);
            }

            // Detect pricing inconsistencies before merging
            if (apiData && webData) {
                const inconsistencies = detectPricingInconsistencies(apiData, webData);
                if (inconsistencies.length > 0) {
                    logger.warn(`Initial fetch found ${inconsistencies.length} pricing inconsistencies`);
                }
            }

            // Merge data if both sources available
            let finalData = webData;
            if (apiData && webData) {
                finalData = mergeAPIDataWithWebData(apiData, webData);
            } else if (apiData && !webData) {
                finalData = apiData;
            }

            if (finalData) {
                lineupCache.data = finalData;
                lineupCache.lastUpdated = new Date().toISOString();
                logger.info(`Initial data loaded successfully with ${finalData.shows.length} shows`);
            }
        } catch (error) {
            logger.error('Initial data fetch failed:', error);
        }
    })();
});
