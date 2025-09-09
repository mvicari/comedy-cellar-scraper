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
const logger = require('./utils/logger').child('Server');
const config = require('./config/default');

// Initialize API client and analytics store
const comedyCellarAPI = new ComedyCellarAPIClient();
const analyticsStore = new AnalyticsStore();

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

// In-memory cache for lineup data
const lineupCache = {
    data: null,
    lastUpdated: null,
    cacheTimeSeconds: config.cache.timeSeconds || 300 // Using config value with fallback
};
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
        // Build a complete date range from today for configured horizon,
        // then union with any dates we already found via web scraping.
        const tzNow = new Date();
        const horizonDays = (config.scraping && Number.isFinite(config.scraping.daysAhead))
            ? config.scraping.daysAhead
            : 60;
        const range = [];
        for (let i = 0; i <= horizonDays; i++) {
            const d = new Date(tzNow);
            d.setDate(tzNow.getDate() + i);
            range.push(d.toISOString().split('T')[0]);
        }
        const fromWeb = (webData && webData.shows) ? webData.shows.map(s => s.date) : [];
        const uniqueDates = [...new Set([...range, ...fromWeb])].sort();
        logger.debug(`Fetching API data for ${uniqueDates.length} dates (horizon ${horizonDays}d)`);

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

        // Create a map of web shows by date, time, and venue for quick lookup
        const webShowMap = new Map();
        mergedShows.forEach(show => {
            const venueKey = (show.venue || show.cityCode || '').toString();
            const key = `${show.date}_${show.time}_${venueKey}`;
            webShowMap.set(key, show);
        });

        // Merge API data into web shows; add API-only shows that aren't present
        let mergedCount = 0;
        let addedCount = 0;
        apiShows.forEach(apiShow => {
            const venueKey = (apiShow.venue || apiShow.cityCode || '').toString();
            const key = `${apiShow.date}_${apiShow.time}_${venueKey}`;
            const webShow = webShowMap.get(key);

            if (webShow) {
                // Merge API data into existing web show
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

                mergedCount++;
            } else {
                // Add API-only show when we didn't scrape it (common when site blocks HTML or rate-limits)
                mergedShows.push(apiShow);
                addedCount++;
            }
        });

        logger.info(`Successfully merged ${mergedCount} API shows; added ${addedCount} API-only shows`);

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

            // Fetch API data for ALL dates that have shows
            let apiData = null;
            if (webData && webData.shows && webData.shows.length > 0) {
                logger.info('Fetching API data for ALL dates with shows...');
                apiData = await fetchAPIDataForAllDates(webData);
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

// Serve the main page
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});
// Schedule data refresh using config cache time
const cronSchedule = `*/${Math.floor(config.cache.timeSeconds / 60)} * * * *`;
logger.info(`Setting up cron job to refresh data every ${Math.floor(config.cache.timeSeconds / 60)} minutes`);

cron.schedule(cronSchedule, async () => {
    logger.info('Scheduled data refresh...');

    // Get web scraped data for comprehensive coverage
    const webData = await scrapeLineupData();

    // Fetch API data for ALL dates that have shows
    let apiData = null;
    if (webData && webData.shows && webData.shows.length > 0) {
        logger.info('Scheduled refresh: Fetching API data for ALL dates with shows...');
        apiData = await fetchAPIDataForAllDates(webData);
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

            // Fetch API data for ALL dates that have shows
            let apiData = null;
            if (webData && webData.shows && webData.shows.length > 0) {
                logger.info('Initial fetch: Getting API data for ALL dates with shows...');
                apiData = await fetchAPIDataForAllDates(webData);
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
