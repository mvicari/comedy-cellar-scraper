const ComprehensiveComedyCellarScraper = require('../comprehensive-scraper');
const ComedyCellarAPIClient = require('../lib/ComedyCellarAPIClient');
const logger = require('../utils/logger').child('LineupService');
const config = require('../config/default');
const fs = require('fs').promises;
const path = require('path');
const { VENUE_NAMES } = require('../constants/venues');

const CACHE_FILE = path.join(process.cwd(), 'data', 'lineup-cache.json');

/**
 * Lineup Service
 * Main facade for lineup data operations
 * Handles data fetching, caching, and filtering for comedy shows
 * @module services
 */
class LineupService {
    /**
     * Initialize LineupService
     * @param {CacheService} cacheService - Cache service instance
     * @param {PushService} [pushService] - Optional push notification service
     */
    constructor(cacheService, pushService = null) {
        this.cacheService = cacheService;
        this.pushService = pushService;
        this.scraper = new ComprehensiveComedyCellarScraper();
        this.apiClient = new ComedyCellarAPIClient();

        // In-memory state for pricing and last update
        // We could move this to CacheService or Database if persistence is needed
        this.state = {
            data: null,
            lastUpdated: null,
            pricingData: {
                lastUpdated: null,
                sources: new Map(),
                inconsistencies: []
            }
        };

        // Refresh coordination.
        // `pendingRefreshes` dedupes identical in-flight windows; `refreshChain` serializes
        // execution so two tiers never scrape concurrently (and no tier gets silently dropped).
        this.pendingRefreshes = new Map();
        this.refreshChain = Promise.resolve();
        this.loadStateFromFile().catch(err => logger.warn('Failed to load initial state:', err.message));

        this.ENABLE_API_ENRICH = process.env.API_ENRICH !== 'false';
    }

    /**
     * Back-compat shim: older code and tests checked `refreshPromise` to detect an
     * in-flight refresh. Report the full-window refresh if one is running.
     * @returns {Promise|null}
     */
    get refreshPromise() {
        return this.pendingRefreshes.get('full') || null;
    }

    /**
     * Load lineup state from disk
     * @returns {Promise<void>}
     * @throws {Error} If file read or parse fails
     */
    async loadStateFromFile() {
        try {
            const data = await fs.readFile(CACHE_FILE, 'utf8');
            const parsed = JSON.parse(data);

            // Rehydrate Map
            if (parsed.pricingData && parsed.pricingData.sources) {
                parsed.pricingData.sources = new Map(parsed.pricingData.sources);
            }

            this.state = parsed;
            logger.info('Loaded lineup state from file');
        } catch (error) {
            if (error.code !== 'ENOENT') {
                logger.error('Error loading state from file:', error);
            }
        }
    }

    /**
     * Save lineup state to disk
     * @returns {Promise<void>}
     * @throws {Error} If file write fails
     */
    async saveStateToFile() {
        try {
            // Serialize Map
            const stateToSave = {
                ...this.state,
                pricingData: {
                    ...this.state.pricingData,
                    sources: Array.from(this.state.pricingData.sources.entries())
                }
            };

            // Ensure directory exists
            await fs.mkdir(path.dirname(CACHE_FILE), { recursive: true });
            await fs.writeFile(CACHE_FILE, JSON.stringify(stateToSave, null, 2));

            // Also save a simplified version to public/lineup.json for frontend fallback/static hosting
            try {
                const publicPath = path.join(process.cwd(), 'public', 'lineup.json');
                const publicData = {
                    shows: this.state.data?.shows || [],
                    lastUpdated: this.state.lastUpdated,
                    totalShows: this.state.data?.shows?.length || 0
                };
                await fs.writeFile(publicPath, JSON.stringify(publicData, null, 2));
                logger.debug('Updated public fallback lineup.json');
            } catch (publicError) {
                logger.warn('Failed to update public fallback lineup.json:', publicError.message);
            }

            logger.debug('Saved lineup state to file');
        } catch (error) {
            logger.error('Error saving state to file:', error);
        }
    }

    /**
     * Get the current lineup, refreshing if necessary
     * @param {Object} filters - Filter options
     * @param {string} filters.date - Filter by date (YYYY-MM-DD)
     * @param {string} filters.location - Filter by location name
     * @returns {Promise<Object|null>} Lineup data object or null if unavailable
     * @returns {Array} returns.shows - Array of show objects
     * @returns {string} returns.lastUpdated - Last update timestamp
     * @returns {number} returns.totalShows - Total number of shows
     */
    async getLineup(filters = {}) {
        const { date, location } = filters;
        const cacheTimeSeconds = config.cache?.timeSeconds || 300;

        // Check if we need to refresh
        const now = new Date();
        const cacheAge = this.state.lastUpdated
            ? (now - new Date(this.state.lastUpdated)) / 1000
            : Infinity;

        if (!this.state.data) {
            await this.refreshLineup();
        } else if (cacheAge > cacheTimeSeconds) {
            // Background refresh if stale but we have existing data
            this.refreshLineup().catch(err => logger.error('Background refresh failed:', err.message));
        }

        if (!this.state.data) {
            return null;
        }

        // Filter data
        let filteredShows = this.state.data.shows || [];

        // Filter out shows without comedians (empty time slots), unless explicitly allowed
        // Previously we filtered aggressively, but some shows might be valid without comedians if they are special events
        filteredShows = filteredShows.filter(show => {
            const hasComedians = show.comedians && show.comedians.length > 0;
            const isSpecialShowWithTitle = show.isSpecialShow && show.showTitle;
            const hasValidNote = show.note && show.note.trim().length > 0;

            // If it's a show with a reservation URL, it's likely a real show even without comedians listed yet
            const hasReservation = !!show.reservationUrl;

            return hasComedians || isSpecialShowWithTitle || hasValidNote || hasReservation;
        });

        if (date) {
            filteredShows = filteredShows.filter(show =>
                (show.displayDate || show.date) === date || (show.displayDate || show.date).startsWith(date)
            );
        }

        if (location) {
            filteredShows = filteredShows.filter(show =>
                show.venue === location ||
                show.location?.toLowerCase().includes(location.toLowerCase()) ||
                show.city === location ||
                show.cityCode === location
            );
        }

        return {
            shows: filteredShows,
            lastUpdated: this.state.lastUpdated,
            totalShows: filteredShows.length
        };
    }

    /**
     * Refresh lineup data from the scraper.
     *
     * Identical in-flight windows are deduped; different windows are serialized so two
     * tiers never scrape at the same time.
     *
     * @param {Object} [options]
     * @param {number} [options.startOffset=0] - First day of the window (offset from today)
     * @param {number} [options.daysAhead] - Last day of the window (offset from today)
     * @param {string} [options.label] - Human-readable tier name for logs
     * @returns {Promise<Object|null>} Refreshed lineup data or null if failed
     */
    async refreshLineup(options = {}) {
        const startOffset = Math.max(0, Number(options.startOffset) || 0);
        const daysAhead = Number(options.daysAhead) || config.scraping?.daysAhead || 90;
        const isPartial = startOffset > 0 || daysAhead < (config.scraping?.daysAhead || 90);
        const key = isPartial ? `${startOffset}-${daysAhead}` : 'full';
        const label = options.label || (isPartial ? `days ${startOffset}-${daysAhead}` : 'full horizon');

        const existing = this.pendingRefreshes.get(key);
        if (existing) {
            logger.info(`Refresh already in progress for ${label}, reusing it...`);
            return existing;
        }

        const run = async () => {
            logger.info(`Refreshing lineup data (${label})...`);
            try {
                // Clear stale pricing data
                this.clearStalePricingData();

                const windowData = await this.scrapeLineupData({ startOffset, daysAhead });
                if (!windowData) return null;

                // Track pricing data from the comprehensive result
                windowData.shows.forEach(show => {
                    if (show.cover) {
                        this.trackPricingData(show, show.dataSource || 'unknown');
                    }
                });

                const previousShows = this.state.data?.shows || [];
                const finalData = isPartial
                    ? this.mergeWindowIntoState(windowData, { startOffset, daysAhead })
                    : windowData;

                this.state.data = finalData;
                this.state.lastUpdated = new Date().toISOString();
                await this.saveStateToFile();
                logger.info(`Lineup refreshed successfully (${label}): ${finalData.shows.length} shows total`);

                // Notify push subscribers about favorites newly added to lineups
                if (this.pushService) {
                    this.pushService.notifyLineupChanges(previousShows, finalData.shows)
                        .catch(err => logger.warn('Push notification pass failed:', err.message));
                }
                return finalData;
            } catch (error) {
                logger.error(`Error refreshing lineup (${label}):`, error);
                throw error;
            }
        };

        // Serialize behind any refresh already running, but surface this call's own result.
        const promise = this.refreshChain.then(run, run);
        this.pendingRefreshes.set(key, promise);

        // Keep the chain alive regardless of outcome so one failure can't wedge the queue.
        this.refreshChain = promise.catch(() => null);
        promise.catch(() => null).finally(() => {
            if (this.pendingRefreshes.get(key) === promise) {
                this.pendingRefreshes.delete(key);
            }
        });

        return promise;
    }

    /**
     * Merge a freshly-scraped window into the existing full show list.
     *
     * Shows whose date falls inside the window are replaced wholesale by the new scrape
     * (so cancellations and lineup changes propagate); shows outside the window are kept
     * as-is. Past shows are dropped.
     *
     * @param {Object} windowData - Result from a windowed scrape
     * @param {Object} bounds
     * @param {number} bounds.startOffset
     * @param {number} bounds.daysAhead
     * @returns {Object} Merged lineup data
     */
    mergeWindowIntoState(windowData, bounds) {
        const existing = this.state.data?.shows || [];
        const { start, end } = this.windowDateBounds(bounds);
        const todayNY = this.nyDateString(0);

        const outsideWindow = existing.filter(show => {
            const date = show.displayDate || show.date;
            if (!date) return false;
            if (date < todayNY) return false; // drop shows that have rolled into the past
            return date < start || date > end;
        });

        const merged = [...outsideWindow, ...windowData.shows];
        merged.sort((a, b) => {
            const dateA = a.displayDate || a.date || '';
            const dateB = b.displayDate || b.date || '';
            if (dateA !== dateB) return dateA.localeCompare(dateB);
            return String(a.time || '').localeCompare(String(b.time || ''));
        });

        return {
            ...(this.state.data || {}),
            ...windowData,
            shows: merged,
            totalShows: merged.length,
            lastUpdated: new Date().toISOString()
        };
    }

    /**
     * Get the YYYY-MM-DD date in New York, offset by N days.
     * @param {number} offsetDays
     * @returns {string}
     */
    nyDateString(offsetDays = 0) {
        const d = new Date();
        d.setUTCDate(d.getUTCDate() + offsetDays);
        return new Intl.DateTimeFormat('en-CA', {
            timeZone: 'America/New_York',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit'
        }).format(d);
    }

    /**
     * Convert day offsets into inclusive YYYY-MM-DD bounds.
     * @param {Object} bounds
     * @returns {{start: string, end: string}}
     */
    windowDateBounds({ startOffset, daysAhead }) {
        return {
            start: this.nyDateString(startOffset),
            end: this.nyDateString(daysAhead)
        };
    }

    /**
     * Scrape lineup data using comprehensive scraper
     * @param {Object} [options]
     * @param {number} [options.startOffset=0]
     * @param {number} [options.daysAhead]
     * @returns {Promise<Object|null>} Scraped data or null if no data available
     */
    async scrapeLineupData(options = {}) {
        try {
            const daysAhead = Number(options.daysAhead) || config.scraping?.daysAhead || 90;
            const startOffset = Math.max(0, Number(options.startOffset) || 0);

            const data = await this.scraper.scrapeAllUpcomingShows(daysAhead, { startOffset });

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

    mergeAPIDataWithWebData(apiData, webData) {
        try {
            if (!apiData?.shows || !webData?.shows) {
                return webData;
            }

            const mergedShows = [...webData.shows];
            const webShowMap = new Map();

            mergedShows.forEach(show => {
                const key = `${show.date}_${show.time}`;
                webShowMap.set(key, show);
            });

            apiData.shows.forEach(apiShow => {
                const key = `${apiShow.date}_${apiShow.time}`;
                const webShow = webShowMap.get(key);

                if (webShow) {
                    if (webShow.cover) this.trackPricingData(webShow, 'web_scraping');
                    if (apiShow.cover) this.trackPricingData(apiShow, 'api');

                    // Update fields from API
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

                    if (apiShow.isSpecialShow) {
                        webShow.isSpecialShow = apiShow.isSpecialShow;
                        webShow.showTitle = apiShow.showTitle;
                        webShow.showDescription = apiShow.showDescription;
                    }

                    if (webShow.cover) this.trackPricingData(webShow, 'merged');
                } else {
                    // API show not found in web data - likely a missing show from scraper or only available via API
                    // Add it to the lineup if it doesn't look like a duplicate

                    // Simple check to avoid duplicates with slightly different times not caught by key matching
                    // Check if there's a web show at the same venue within +/- 15 mins
                    const apiTime = apiShow.time; // "7:00 pm"
                    const hasCloseMatch = mergedShows.some(s => {
                        if (s.venue !== apiShow.venue) return false;
                        if (s.date !== apiShow.date) return false;
                        // Simple string match for now as times are normalized
                        return s.time === apiTime;
                    });

                    if (!hasCloseMatch) {
                        logger.info(`Adding API-only show: ${apiShow.time} at ${apiShow.venue}`);
                        this.trackPricingData(apiShow, 'api_only');

                        mergedShows.push({
                            ...apiShow,
                            dataSource: 'api',
                            lastUpdated: new Date().toISOString()
                        });
                    }
                }
            });

            return {
                ...webData,
                shows: mergedShows,
                lastUpdated: new Date().toISOString()
            };
        } catch (error) {
            logger.error('Error merging API data:', error);
            return webData;
        }
    }

    /**
     * Track pricing data for a show
     * @param {Object} show - Show object containing pricing info
     * @param {string} source - Data source (web_scraping, api, merged, api_only)
     * @returns {void}
     */
    trackPricingData(show, source) {
        const now = new Date().toISOString();
        const pricingKey = `${show.date}_${show.time}_${show.venue}`;

        this.state.pricingData.sources.set(pricingKey, {
            source,
            cover: show.cover,
            coverPrice: show.coverPrice,
            timestamp: now,
            showId: show.id || show.timestamp
        });
    }

    clearStalePricingData() {
        const now = new Date();
        const staleThreshold = 600; // 10 minutes

        for (const [key, data] of this.state.pricingData.sources) {
            const age = (now - new Date(data.timestamp)) / 1000;
            if (age > staleThreshold) {
                this.state.pricingData.sources.delete(key);
            }
        }
        this.state.pricingData.lastUpdated = now.toISOString();
    }

    /**
     * Get lineup statistics
     * @returns {Object} Stats object with total shows, last updated time, and pricing stats
     * @returns {number} returns.totalShows - Total number of shows
     * @returns {string} returns.lastUpdated - Last update timestamp
     * @returns {Object} returns.pricingStats - Pricing statistics
     */
    getStats() {
        return {
            totalShows: this.state.data?.shows?.length || 0,
            lastUpdated: this.state.lastUpdated,
            pricingStats: {
                totalTrackedPrices: this.state.pricingData.sources.size,
                inconsistenciesCount: this.state.pricingData.inconsistencies.length
            }
        };
    }

    /**
     * Get all shows from current lineup
     * @returns {Array} Array of show objects
     */
    getAllShows() {
        return this.state.data?.shows || [];
    }

    /**
     * Get available locations
     * @returns {Object} Object mapping location keys to names
     * @returns {string} returns.macdougal - Comedy Cellar MacDougal St
     * @returns {string} returns.fatblackpussycat - Fat Black Pussycat
     * @returns {string} returns.villageunderground - Village Underground
     */
    getLocations() {
        return { ...VENUE_NAMES };
    }
}

module.exports = LineupService;
