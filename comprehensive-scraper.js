const axios = require('axios');
const cheerio = require('cheerio');

// Modularized helpers
const { convertTo24Hour, compareShowTimes } = require('./scraper/time');
const { extractShowsFromHtml } = require('./scraper/parsing');
const { markAlmostSoldOutFromReservation } = require('./scraper/reservation');
const { removeDuplicates } = require('./scraper/dedupe');

// Load logger if available, otherwise create a basic console logger
let logger;
try {
    logger = require('./utils/logger').child('Scraper');
} catch (error) {
    logger = {
        debug: console.debug || console.log,
        info: console.info || console.log,
        warn: console.warn,
        error: console.error
    };
}

// Load config if available, otherwise use defaults
let config;
try {
    config = require('./config/default');
} catch (error) {
    config = {
        scraping: {
            daysAhead: 30,
            delayMs: 100,
            enrichReservationAlmost: false
        }
    };
}

class ComprehensiveComedyCellarScraper {
    constructor() {
        this.baseUrl = 'https://www.comedycellar.com';
        this.apiUrl = 'https://www.comedycellar.com/lineup/api/';
        // This maps the external "venue" param for the lineup API. Currently only 'newyork'.
        this.venues = {
            newyork: 'New York'
        };
        // Not currently used but kept for compatibility
        this.venueNames = {
            newyork: {
                macdougal: 'MacDougal Street',
                fatblackpussycat: 'Fat Black Pussy Cat',
                villageunderground: 'Village Underground'
            }
        };
    }

    /**
     * Scrape all upcoming shows from Comedy Cellar
     * @param {number} daysAhead - Number of days ahead to scrape (defaults to config value or 30)
     * @returns {Promise<Object>} - Shows data with metadata
     */
    async scrapeAllUpcomingShows(daysAhead = config.scraping.daysAhead || 30) {
        try {
            logger.info(`Scraping Comedy Cellar shows for next ${daysAhead} days...`);

            const allShows = [];

            // Always generate dates using New York time to avoid UTC rollover issues
            const timeZone = 'America/New_York';
            const dateFormatter = new Intl.DateTimeFormat('en-CA', {
                timeZone,
                year: 'numeric',
                month: '2-digit',
                day: '2-digit'
            });
            const timeFormatter = new Intl.DateTimeFormat('en-US', {
                timeZone,
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
                hour12: false
            });
            const today = new Date();

            // Generate date range starting from today, include an extra day for late shows
            const dates = [];
            for (let i = 0; i < daysAhead + 1; i++) {
                const date = new Date(today);
                // increment using UTC to ensure consistent 24h steps
                date.setUTCDate(date.getUTCDate() + i);
                dates.push(dateFormatter.format(date));
            }

            // Build task list for all venue/date combinations
            const tasks = [];
            for (const [venueCode, venueName] of Object.entries(this.venues)) {
                logger.debug(`Preparing tasks for ${venueName} (${venueCode})...`);
                for (const date of dates) {
                    tasks.push({ venueCode, date });
                }
            }

            // Simple bounded concurrency runner
            const limit = Math.max(1, Number(config.scraping.concurrency || 3));
            const delayMs = Math.max(0, Number(config.scraping.delayMs || 0));
            let idx = 0;
            const runWorker = async () => {
                while (idx < tasks.length) {
                    const current = idx++;
                    const { venueCode, date } = tasks[current];
                    try {
                        const shows = await this.scrapeVenueDate(venueCode, date);
                        if (shows && shows.length > 0) {
                            logger.debug(`${date}: ${shows.length} shows found for ${venueCode}`);
                            allShows.push(...shows);
                        }
                    } catch (error) {
                        logger.warn(`Error scraping ${date}: ${error.message}`);
                    } finally {
                        if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
                    }
                }
            };

            const workers = Array.from({ length: limit }, () => runWorker());
            await Promise.all(workers);

            // Remove duplicates and filter out past shows using NY timezone
            const uniqueShows = removeDuplicates(allShows);

            // Get current date and time in New York
            const now = new Date();

            const currentDateNY = dateFormatter.format(now);
            const currentTimeNY = timeFormatter.format(now);

            logger.debug(`Current NY date: ${currentDateNY}, time: ${currentTimeNY}`);

            // Filter out shows that have already passed - improved late show handling
            const futureShows = uniqueShows.filter((show) => {
                const showTime = convertTo24Hour(show.time);
                
                // Log each show being evaluated for debugging
                logger.debug(`Evaluating show: ${show.date} ${show.time} (${showTime}) - displayDate: ${show.displayDate}`);
                
                // If show date is in the future, always include it
                if (show.date > currentDateNY) {
                    logger.debug(`Future show kept: ${show.date} ${show.time}`);
                    return true;
                }
                
                // For shows on current date, check time
                if (show.date === currentDateNY) {
                    if (showTime) {
                        const isLateShow = showTime < '06:00:00';
                        if (isLateShow) {
                            // Keep late shows if we're still in the early morning hours
                            if (currentTimeNY < '06:00:00' && showTime > currentTimeNY) {
                                logger.debug(`Keeping late show ${show.time} (${showTime}) as future show`);
                                return true;
                            } else {
                                logger.debug(`Filtering out past late show: ${show.time} (${showTime})`);
                            }
                        } else if (showTime > currentTimeNY) {
                            logger.debug(`Keeping future show today: ${show.time} (${showTime})`);
                            return true;
                        } else {
                            logger.debug(`Filtering out past show: ${show.time} (${showTime})`);
                        }
                    }
                }
                
                // Special handling for late shows (12am-6am) scheduled for today
                // These shows have show.date === currentDateNY but may have displayDate = yesterday
                if (show.date === currentDateNY) {
                    const isLateShow = showTime && showTime < '06:00:00';
                    if (isLateShow) {
                        // Late shows scheduled for today are future shows if:
                        // 1. We're before the show time (same day, early morning)
                        // 2. We're after 6am (meaning the show is tonight/early tomorrow morning)
                        
                        if (currentTimeNY < '06:00:00') {
                            // We're in early morning hours
                            if (showTime > currentTimeNY) {
                                logger.debug(`Keeping future late show (early morning): ${show.date} ${show.time} (${showTime})`);
                                return true;
                            } else {
                                logger.debug(`Filtering out past late show (early morning): ${show.time} (${showTime})`);
                                return false;
                            }
                        } else {
                            // We're after 6am, so late shows scheduled for today are tonight's shows
                            logger.debug(`Keeping late show scheduled for tonight: ${show.date} ${show.time} (${showTime})`);
                            return true;
                        }
                    }
                }
                
                logger.debug(`Filtered out show: ${show.date} ${show.time}`);
                return false;
            });

            futureShows.sort((a, b) => {
                if (a.date !== b.date) return a.date.localeCompare(b.date);
                if (a.time !== b.time) return compareShowTimes(a.time, b.time);
                return a.location.localeCompare(b.location);
            });

            logger.info(`Total unique shows found: ${uniqueShows.length}`);
            logger.info(`Future shows (after ${currentDateNY} ${currentTimeNY}): ${futureShows.length}`);

            // Keep all future shows for display
            const currentDisplayShows = futureShows;
            logger.debug(`Shows for display (displayDate >= ${currentDateNY}): ${currentDisplayShows.length}`);

            const showsWithSource = currentDisplayShows.map((show) => ({
                ...show,
                dataSource: 'web_scraping',
                lastUpdated: new Date().toISOString()
            }));

            return {
                shows: showsWithSource,
                lastUpdated: new Date().toISOString(),
                source: 'comprehensive_scraper',
                totalShows: showsWithSource.length,
                venues: this.venues,
                dateRange: {
                    start: dates[0],
                    end: dates[dates.length - 1],
                    days: dates.length
                }
            };
        } catch (error) {
            logger.error(`Error in comprehensive scraping: ${error.message}`);
            logger.error(`Stack trace: ${error.stack}`);
            return null;
        }
    }

    /**
     * Scrape shows for a specific venue and date
     * @param {string} venueCode - Venue code (e.g., 'newyork')
     * @param {string} date - Date in YYYY-MM-DD format
     * @returns {Promise<Array>} - Array of shows for this venue and date
     */
    async scrapeVenueDate(venueCode, date) {
        try {
            const response = await axios.post(
                this.apiUrl,
                `action=cc_get_shows&json=${JSON.stringify({ date, venue: venueCode, type: 'lineup' })}`,
                {
                    headers: {
                        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
                        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36',
                        Referer: 'https://www.comedycellar.com/new-york-line-up/'
                    },
                    timeout: 10000
                }
            );

            if (response.data && response.data.show && response.data.show.html) {
                const $ = cheerio.load(response.data.show.html);
                const shows = extractShowsFromHtml($, date, venueCode);
                if (config.scraping && config.scraping.enrichReservationAlmost) {
                    await markAlmostSoldOutFromReservation(shows);
                }
                return shows;
            }
            return [];
        } catch (error) {
            logger.warn(`Error scraping venue ${venueCode} on ${date}: ${error.message}`);
            return [];
        }
    }
}

if (require.main === module) {
    const daysAheadArg = parseInt(process.argv[2], 10);
    const daysAhead = Number.isFinite(daysAheadArg) ? daysAheadArg : (config.scraping.daysAhead || 30);
    const scraper = new ComprehensiveComedyCellarScraper();
    scraper
        .scrapeAllUpcomingShows(daysAhead)
        .then((data) => {
            console.log(JSON.stringify(data, null, 2));
        })
        .catch((err) => {
            console.error('Error running scraper:', err);
            process.exit(1);
        });
}

module.exports = ComprehensiveComedyCellarScraper;
