const ComprehensiveComedyCellarScraper = require('../comprehensive-scraper');
const ComedyCellarAPIClient = require('../lib/ComedyCellarAPIClient');
const logger = require('../utils/logger').child('LineupService');
const config = require('../config/default');
const fs = require('fs').promises;
const path = require('path');

const CACHE_FILE = path.join(process.cwd(), 'data', 'lineup-cache.json');

class LineupService {
    constructor(cacheService) {
        this.cacheService = cacheService;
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

        this.refreshPromise = null;
        this.loadStateFromFile().catch(err => logger.warn('Failed to load initial state:', err.message));
        
        this.ENABLE_API_ENRICH = process.env.API_ENRICH !== 'false';
    }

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
            logger.debug('Saved lineup state to file');
        } catch (error) {
            logger.error('Error saving state to file:', error);
        }
    }

    /**
     * Get the current lineup, refreshing if necessary
     */
    async getLineup(filters = {}) {
        const { date, location } = filters;
        const cacheTimeSeconds = config.cache?.timeSeconds || 300;
        
        // Check if we need to refresh
        const now = new Date();
        const cacheAge = this.state.lastUpdated
            ? (now - new Date(this.state.lastUpdated)) / 1000
            : Infinity;

        if (!this.state.data || cacheAge > cacheTimeSeconds) {
            await this.refreshLineup();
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
     * Refresh the lineup data
     */
    async refreshLineup() {
        if (this.refreshPromise) {
            logger.info('Refresh already in progress, waiting for it to complete...');
            return this.refreshPromise;
        }

        this.refreshPromise = (async () => {
            logger.info('Refreshing lineup data...');
            try {
                // Clear stale pricing data
                this.clearStalePricingData();

                // Scrape web data (which internally prioritizes API data if ENABLE_API_ENRICH is true or default scraper behavior)
                const webData = await this.scrapeLineupData();

                // Use the comprehensive data directly, as it already prioritizes API and enriches with HTML details
                // This avoids redundant API calls and ensures consistency with the scraper's logic
                let finalData = webData;

                // Track pricing data from the comprehensive result
                if (finalData && finalData.shows) {
                    finalData.shows.forEach(show => {
                        if (show.cover) {
                            this.trackPricingData(show, show.dataSource || 'unknown');
                        }
                    });
                }

                if (finalData) {
                    this.state.data = finalData;
                    this.state.lastUpdated = new Date().toISOString();
                    await this.saveStateToFile();
                    logger.info('Lineup refreshed successfully');
                    return finalData;
                }
            } catch (error) {
                logger.error('Error refreshing lineup:', error);
                throw error;
            } finally {
                this.refreshPromise = null;
            }
            return null;
        })();

        return this.refreshPromise;
    }

    async scrapeLineupData() {
        try {
            const daysAhead = config.scraping?.daysAhead || 90;
            logger.info(`Scraping Comedy Cellar shows for next ${daysAhead} days...`);
            
            const data = await this.scraper.scrapeAllUpcomingShows(daysAhead);
            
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

    async fetchAPIDataForAllDates(webData) {
        try {
            if (!webData || !webData.shows || webData.shows.length === 0) {
                return null;
            }

            const uniqueDates = [...new Set(webData.shows.map(show => show.date))].sort();
            logger.debug(`Found ${uniqueDates.length} unique dates to fetch API data for`);

            const apiDataPromises = uniqueDates.map(async (date, index) => {
                // Add delay between requests
                if (index > 0) {
                    await new Promise(resolve => setTimeout(resolve, 2000));
                }

                try {
                    return await this.apiClient.getShowsForDate(date);
                } catch (error) {
                    logger.warn(`Failed to fetch API data for ${date}:`, error.message);
                    return null;
                }
            });

            const apiResults = await Promise.all(apiDataPromises);
            const allApiShows = [];
            
            apiResults.forEach((result) => {
                if (result && result.shows && result.shows.length > 0) {
                    allApiShows.push(...result.shows);
                }
            });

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

    detectPricingInconsistencies(apiData, webData) {
        const inconsistencies = [];
        if (!apiData || !webData) return inconsistencies;

        const apiShowsMap = new Map();
        const webShowsMap = new Map();

        apiData.shows.forEach(show => {
            apiShowsMap.set(`${show.date}_${show.time}_${show.venue}`, show);
        });

        webData.shows.forEach(show => {
            webShowsMap.set(`${show.date}_${show.time}_${show.venue}`, show);
        });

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
            }
        }

        this.state.pricingData.inconsistencies = inconsistencies;
        return inconsistencies;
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
    
    getAllShows() {
        return this.state.data?.shows || [];
    }
    
    getLocations() {
        // Hardcoded for now as it was in server.js, ideally should come from config or scraper
        return {
            macdougal: 'Comedy Cellar (MacDougal St)',
            fatblackpussycat: 'Fat Black Pussy Cat',
            villageunderground: 'Village Underground'
        };
    }
}

module.exports = LineupService;
