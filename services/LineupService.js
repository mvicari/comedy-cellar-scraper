const ComprehensiveComedyCellarScraper = require('../comprehensive-scraper');
const ComedyCellarAPIClient = require('../lib/ComedyCellarAPIClient');
const cellarHttp = require('../lib/cellarHttp');
const logger = require('../utils/logger').child('LineupService');
const config = require('../config/default');
const fs = require('fs').promises;
const path = require('path');
const { VENUE_NAMES } = require('../constants/venues');
const { compareShowTimes, addDaysToYMD } = require('../scraper/time');
const { mergeHtmlShows } = require('../scraper/mergeHtmlShows');

const CACHE_FILE = path.join(process.cwd(), 'data', 'lineup-cache.json');

/**
 * Write via temp file + rename so a crash or full disk mid-write can never leave a
 * truncated JSON file behind (which would make the next boot start with no data).
 * @param {string} filePath
 * @param {string} contents
 * @returns {Promise<void>}
 */
async function writeFileAtomic(filePath, contents) {
    const tmpPath = `${filePath}.${process.pid}.tmp`;
    await fs.writeFile(tmpPath, contents);
    await fs.rename(tmpPath, filePath);
}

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
        // When the last *request-triggered* refresh started (success or not). Only getLineup
        // stamps this, so a scrape that keeps failing can't be re-triggered per request,
        // while scheduled tiers never use up the safety-net cooldown.
        this.lastRefreshAttemptAt = null;
        this.stateLoaded = this.loadStateFromFile()
            .catch(err => logger.warn('Failed to load initial state:', err.message));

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

            // A refresh may have completed while the file was being read; never let the
            // older on-disk snapshot clobber fresher in-memory data.
            if (this.state.data) {
                logger.debug('Skipping disk state: in-memory data is already populated');
                return;
            }

            // Rehydrate Map (tolerate older/partial files without pricingData)
            const pricingData = parsed.pricingData || {};
            this.state = {
                ...parsed,
                pricingData: {
                    lastUpdated: pricingData.lastUpdated || null,
                    sources: new Map(pricingData.sources || []),
                    inconsistencies: pricingData.inconsistencies || []
                }
            };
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
            // Compact JSON: this file is internal and rewritten on every refresh
            await writeFileAtomic(CACHE_FILE, JSON.stringify(stateToSave));

            // Also save a simplified version to public/lineup.json for frontend fallback/static hosting
            try {
                const publicPath = path.join(process.cwd(), 'public', 'lineup.json');
                const publicData = {
                    shows: this.state.data?.shows || [],
                    lastUpdated: this.state.lastUpdated,
                    totalShows: this.state.data?.shows?.length || 0
                };
                await writeFileAtomic(publicPath, JSON.stringify(publicData, null, 2));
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
        // The scheduler owns routine refreshes. A request only triggers one as a safety net
        // when data is much older than any cron cadence would allow; using the 5-minute
        // cache TTL here made every request after 5 minutes kick off an extra full scrape.
        const staleRefreshSeconds = Math.max(cacheTimeSeconds, config.scraping?.staleRefreshSeconds || 1800);

        // Make sure the persisted snapshot has been loaded before deciding there is no data
        await this.stateLoaded;

        // Check if we need to refresh
        const now = Date.now();
        const cacheAge = this.state.lastUpdated
            ? (now - new Date(this.state.lastUpdated)) / 1000
            : Infinity;
        const attemptAge = this.lastRefreshAttemptAt
            ? (now - this.lastRefreshAttemptAt) / 1000
            : Infinity;

        if (!this.state.data) {
            // Join an in-flight refresh, but don't start a new full scrape per request while
            // the site is failing (every request used to start one).
            if (this.pendingRefreshes.has('full')) {
                await this.refreshLineup();
            } else if (attemptAge > cacheTimeSeconds) {
                this.lastRefreshAttemptAt = now;
                await this.refreshLineup();
            }
        } else if (cacheAge > staleRefreshSeconds && attemptAge > staleRefreshSeconds) {
            // Background refresh if stale but we have existing data
            this.lastRefreshAttemptAt = now;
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

        // While the Cellar is blocking us every request would fail fast anyway. Skipping here
        // keeps it to one log line per tick and leaves state exactly as it was.
        const cooldown = cellarHttp.getCooldown();
        if (cooldown.active) {
            logger.warn(`Skipping refresh (${label}): comedycellar.com cooldown until ${cooldown.until}`);
            return null;
        }

        const existing = this.pendingRefreshes.get(key);
        if (existing) {
            logger.info(`Refresh already in progress for ${label}, reusing it...`);
            return existing;
        }

        const run = async () => {
            logger.info(`Refreshing lineup data (${label})...`);
            try {
                // Push diffing needs the persisted baseline, not an empty pre-load state
                await this.stateLoaded;

                // Clear stale pricing data
                this.clearStalePricingData();

                // An empty result (nothing scraped, or every date failed) leaves state untouched
                const scraped = await this.scrapeLineupData({ startOffset, daysAhead });
                if (!scraped) return null;

                // Dates the scraper could not fetch at all keep their previous shows rather than
                // being wiped (and then re-announced to push subscribers once they come back).
                // This must happen before the window replaces its dates in state.
                const previousShows = this.state.data?.shows || [];
                let windowData = this.preserveShowsForFailedDates(scraped, previousShows);
                windowData = this.preserveMissingDetails(windowData, previousShows);
                windowData = this.preserveShowsMissingFromPage(windowData, previousShows);

                // Track pricing data from the comprehensive result
                windowData.shows.forEach(show => {
                    if (show.cover) {
                        this.trackPricingData(show, show.dataSource || 'unknown');
                    }
                });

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
            // Not a text compare: "10:00 pm" would sort before "7:00 pm"
            return compareShowTimes(a.time, b.time);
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
        const todayNY = new Intl.DateTimeFormat('en-CA', {
            timeZone: 'America/New_York',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit'
        }).format(new Date());
        // Calendar-day stepping, the same helper the scraper builds its dates with, so
        // window bounds and scraped dates agree across DST transitions.
        return addDaysToYMD(todayNY, offsetDays);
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
     * Carry previous shows over for dates the scraper reported as failed (network error,
     * non-JSON response), so a transient failure doesn't delete a day's lineup.
     * @param {Object|null} newData - Scraper result (may include `failedDates`)
     * @param {Array} previousShows - Shows currently held in state
     * @returns {Object|null} newData, with carried-over shows merged in when needed
     */
    preserveShowsForFailedDates(newData, previousShows) {
        const failed = new Set(newData?.failedDates || []);
        if (!newData || !failed.size || !previousShows || !previousShows.length) return newData;

        const carried = previousShows.filter(show => failed.has(show.date));
        if (!carried.length) return newData;

        logger.warn(`Keeping ${carried.length} previous shows for ${failed.size} date(s) that failed to scrape`);
        const shows = this.sortShows(newData.shows.filter(show => !failed.has(show.date)).concat(carried));
        return { ...newData, shows, totalShows: shows.length };
    }

    /**
     * Carry previous lineups over for dates where the API answered but the lineup HTML did not.
     * The fresh API shows still win for availability and cancellations; only what comes from
     * the HTML (comedians, titles, shows the API does not list) is taken from the last scrape.
     *
     * @param {Object|null} newData - Scraper result (may include `missingDetailDates`)
     * @param {Array<Object>} previousShows - Shows currently in state
     * @returns {Object|null} newData, with previous details filled in
     */
    preserveMissingDetails(newData, previousShows) {
        const missing = new Set(newData?.missingDetailDates || []);
        if (!missing.size || !previousShows?.length) return newData;

        const previous = previousShows.filter(show => missing.has(show.date));
        const previousById = new Map(previous.filter(show => show.id).map(show => [show.id, show]));

        const unseen = []; // API shows of these dates that the last scrape did not have by id
        const shows = [];
        for (const show of newData.shows) {
            const before = previousById.get(show.id);
            if (!missing.has(show.date)) {
                shows.push(show);
                continue;
            }
            if (!before) {
                unseen.push(show);
                continue;
            }
            shows.push(show.comedians?.length
                ? show
                : {
                    ...show,
                    comedians: before.comedians || [],
                    showTitle: show.showTitle || before.showTitle,
                    showDescription: show.showDescription || before.showDescription,
                    isSpecialShow: show.isSpecialShow || before.isSpecialShow,
                    forwardUrl: show.forwardUrl || before.forwardUrl
                });
        }
        // Shows without an id came from the page. If the API was down when they were first seen,
        // it may list them now, so match before adding them as extras.
        for (const date of missing) {
            const onDate = show => show.date === date;
            shows.push(...mergeHtmlShows(unseen.filter(onDate), previous.filter(show => onDate(show) && !show.id)));
        }

        logger.warn(`Keeping previous lineups for ${missing.size} date(s) whose lineup page failed to load`);
        this.sortShows(shows);
        return { ...newData, shows, totalShows: shows.length };
    }

    /**
     * Keep the known shows for dates where the lineup page loaded but the API did not. The page
     * lists only shows that have a lineup or a title, so on its own it drops the rest of the day.
     * It is still the source for lineups, so previous comedians give way to what it lists now.
     *
     * @param {Object|null} newData - Scraper result (may include `missingApiDates`)
     * @param {Array<Object>} previousShows - Shows currently in state
     * @returns {Object|null} newData, with previously known shows restored
     */
    preserveShowsMissingFromPage(newData, previousShows) {
        const missing = new Set(newData?.missingApiDates || []);
        if (!missing.size || !previousShows?.length) return newData;

        const shows = newData.shows.filter(show => !missing.has(show.date));
        for (const date of missing) {
            const known = previousShows
                .filter(show => show.date === date && show.id)
                .map(show => ({ ...show, comedians: [] }));
            shows.push(...mergeHtmlShows(known, newData.shows.filter(show => show.date === date)));
        }

        logger.warn(`Keeping known shows for ${missing.size} date(s) the reservations API did not answer for`);
        this.sortShows(shows);
        return { ...newData, shows, totalShows: shows.length };
    }

    /**
     * @param {Array<Object>} shows - Sorted in place by date, time, then location
     * @returns {Array<Object>} The same array
     */
    sortShows(shows) {
        return shows.sort((a, b) => {
            if (a.date !== b.date) return String(a.date).localeCompare(String(b.date));
            if (a.time !== b.time) return compareShowTimes(a.time, b.time);
            return String(a.location || '').localeCompare(String(b.location || ''));
        });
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
     * @returns {Object} returns.outbound - Cooldown state for requests to comedycellar.com
     */
    getStats() {
        return {
            totalShows: this.state.data?.shows?.length || 0,
            lastUpdated: this.state.lastUpdated,
            pricingStats: {
                totalTrackedPrices: this.state.pricingData.sources.size,
                inconsistenciesCount: this.state.pricingData.inconsistencies.length
            },
            outbound: {
                cooldown: cellarHttp.getCooldown()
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
