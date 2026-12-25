const axios = require('axios');
const cheerio = require('cheerio');

// Modularized helpers
const { convertTo24Hour, compareShowTimes, normalizeShowTime, addDaysToYMD } = require('./scraper/time');
const { extractShowsFromHtml } = require('./scraper/parsing');
const { markAlmostSoldOutFromReservation } = require('./scraper/reservation');
const { removeDuplicates } = require('./scraper/dedupe');
const { mergeHtmlShows } = require('./scraper/mergeHtmlShows');
const ComedyCellarAPIClient = require('./lib/ComedyCellarAPIClient');
const cellarHttp = require('./lib/cellarHttp');
const { VENUE_NAMES } = require('./constants/venues');

// Load logger using factory to avoid duplication
const { createLogger } = require('./utils/logger-factory');
const logger = createLogger('Scraper');

// Load config if available, otherwise use defaults
let config;
try {
    config = require('./config/default');
} catch (error) {
    config = {
        scraping: {
            daysAhead: 30,
            enrichReservationAlmost: false
        }
    };
}

/**
 * Whether a show has not started yet, given the current New York date/time.
 * Cellar convention: an after-midnight show (before 06:00) is the late show of the
 * date it is listed under, i.e. it starts in the early hours of the NEXT calendar day.
 * @param {Object} show - Show with `date` (YYYY-MM-DD) and 12h `time`
 * @param {string} currentDateNY - YYYY-MM-DD
 * @param {string} currentTimeNY - HH:mm:ss (24h)
 * @returns {boolean}
 */
function isUpcomingShow(show, currentDateNY, currentTimeNY) {
    if (!show || !show.date) return false;
    if (show.date > currentDateNY) return true;

    const showTime = convertTo24Hour(show.time);
    if (!showTime) return false;
    const isLateShow = showTime < '06:00:00';

    if (show.date === currentDateNY) {
        // Today's late show starts after midnight tonight, so it is always still ahead.
        return isLateShow || showTime > currentTimeNY;
    }

    // Yesterday's late show is happening in the early hours of today.
    if (isLateShow && currentTimeNY < '06:00:00' && show.date === addDaysToYMD(currentDateNY, -1)) {
        return showTime > currentTimeNY;
    }
    return false;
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
                fatblackpussycat: 'Fat Black Pussycat',
                villageunderground: 'Village Underground'
            }
        };
        this.apiClient = new ComedyCellarAPIClient();
        // Dates only one of the two sources answered for, collected during one scrape
        this.missingDetailDates = new Set(); // the API did, the lineup page did not
        this.missingApiDates = new Set(); // the lineup page did, the API did not
    }

    /**
     * Scrape upcoming shows from Comedy Cellar.
     *
     * Supports scraping a *window* of the horizon rather than the whole thing, which is
     * what makes tiered refresh possible: the Cellar only publishes regular lineups ~2
     * days ahead, so re-scraping day 90 every five minutes is pure waste.
     *
     * @param {number} daysAhead - Last day of the window, as an offset from today
     * @param {Object} [options]
     * @param {number} [options.startOffset=0] - First day of the window, as an offset from today
     * @returns {Promise<Object>} - Shows data with metadata
     */
    async scrapeAllUpcomingShows(daysAhead = config.scraping.daysAhead || 90, options = {}) {
        try {
            const startOffset = Math.max(0, Number(options.startOffset) || 0);
            if (startOffset > 0) {
                logger.info(`Scraping Comedy Cellar shows for days ${startOffset}-${daysAhead}...`);
            } else {
                logger.info(`Scraping Comedy Cellar shows for next ${daysAhead} days...`);
            }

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
            const todayNY = dateFormatter.format(new Date());

            // Generate the date window (NY calendar days), include an extra day for late shows.
            // Step calendar dates rather than adding 24h to "now": near midnight before the
            // spring-forward transition, now+24h lands two NY calendar days later and skips one.
            const dates = [];
            for (let i = startOffset; i < daysAhead + 1; i++) {
                dates.push(addDaysToYMD(todayNY, i));
            }
            // Dates where every source failed (as opposed to legitimately having no shows),
            // so callers can keep their previous data for them instead of wiping it.
            const failedDates = new Set();
            this.missingDetailDates = new Set();
            this.missingApiDates = new Set();

            if (dates.length === 0) {
                logger.warn(`Empty scrape window (startOffset=${startOffset}, daysAhead=${daysAhead})`);
                return {
                    shows: [],
                    venues: {},
                    lastUpdated: new Date().toISOString(),
                    failedDates: [],
                    missingDetailDates: [],
                    missingApiDates: [],
                    window: { startOffset, daysAhead }
                };
            }

            // Adaptive Scraping Logic
            // Stop if we haven't found shows for this many days past the last known show date
            const MAX_EMPTY_DAYS = config.scraping?.maxEmptyDays || 21;
            // Seed from the FIRST DATE IN THE WINDOW, not from today. Seeding from today
            // would make any window starting more than MAX_EMPTY_DAYS out abort immediately.
            let lastDateWithShows = new Date(dates[0]);

            // Helper to check if we should abort based on empty days
            const shouldAbort = (currentDateStr) => {
                const current = new Date(currentDateStr);
                const diffTime = Math.abs(current - lastDateWithShows);
                const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
                return diffDays > MAX_EMPTY_DAYS;
            };

            // Bounded concurrency. Pacing and block detection live in lib/cellarHttp, so the
            // workers only bound how many dates are in flight at once.
            const limit = Math.max(1, Math.min(Number(config.scraping.concurrency || 5), 10));
            let idx = 0;
            let blocked = false;

            const runWorker = async () => {
                while (idx < dates.length && !blocked) {
                    // Check if we should stop before picking a new date
                    if (idx < dates.length && shouldAbort(dates[idx])) {
                        logger.debug(`Stopping scraper: No shows found for ${MAX_EMPTY_DAYS} days after last confirmed show.`);
                        idx = dates.length;
                        break;
                    }

                    const current = idx++;
                    const date = dates[current];

                    if (!date) break;

                    try {
                        let shows = await this.fetchShowsFromApi(date);
                        if (!shows || shows.length === 0) {
                            logger.debug(`API returned no shows for ${date}, falling back to HTML scraping.`);
                            shows = await this.scrapeVenueDate('newyork', date, { throwOnError: true });
                        }
                        if (shows && shows.length > 0) {
                            logger.debug(`${date}: ${shows.length} shows collected.`);
                            allShows.push(...shows);

                            const showDate = new Date(date);
                            if (showDate > lastDateWithShows) {
                                lastDateWithShows = showDate;
                            }
                        }
                    } catch (error) {
                        failedDates.add(date);
                        if (cellarHttp.isBlockedError(error)) {
                            if (!blocked) logger.warn(`Blocked by comedycellar.com on ${date}; abandoning this scrape`);
                            blocked = true;
                            break;
                        }
                        logger.warn(`Error collecting shows for ${date}: ${error.message}`);
                    }
                }
            };

            const workers = Array.from({ length: limit }, () => runWorker());
            await Promise.all(workers);

            // Dates never reached count as failed, so callers keep their previous lineups
            if (blocked) dates.slice(idx).forEach((date) => failedDates.add(date));

            // Remove duplicates and filter out past shows using NY timezone
            const uniqueShows = removeDuplicates(allShows);

            const now = new Date();
            const currentDateNY = dateFormatter.format(now);
            const currentTimeNY = timeFormatter.format(now);

            logger.debug(`Current NY date: ${currentDateNY}, time: ${currentTimeNY}`);

            const futureShows = uniqueShows.filter((show) => isUpcomingShow(show, currentDateNY, currentTimeNY));

            futureShows.sort((a, b) => {
                if (a.date !== b.date) return a.date.localeCompare(b.date);
                if (a.time !== b.time) return compareShowTimes(a.time, b.time);
                return a.location.localeCompare(b.location);
            });

            logger.info(`Total unique shows found: ${uniqueShows.length}`);
            logger.info(`Future shows (after ${currentDateNY} ${currentTimeNY}): ${futureShows.length}`);

            const showsWithSource = futureShows.map((show) => ({
                ...show,
                dataSource: show.dataSource || 'web_scraping',
                lastUpdated: show.lastUpdated || new Date().toISOString()
            }));

            return {
                shows: showsWithSource,
                lastUpdated: new Date().toISOString(),
                source: 'comprehensive_scraper',
                totalShows: showsWithSource.length,
                venues: VENUE_NAMES,
                failedDates: Array.from(failedDates).sort(),
                missingDetailDates: Array.from(this.missingDetailDates).sort(),
                missingApiDates: Array.from(this.missingApiDates).filter((date) => !failedDates.has(date)).sort(),
                window: { startOffset, daysAhead },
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
     * Attempt to fetch shows via the official reservations API.
     * Returns null on failure so the caller can fall back to HTML scraping.
     */
    async fetchShowsFromApi(date) {
        try {
            const apiData = await this.apiClient.getShowsForDate(date);
            // null is a failed or skipped request; a day without shows is an empty list
            if (!apiData) this.missingApiDates.add(date);
            if (!apiData || !Array.isArray(apiData.shows) || apiData.shows.length === 0) {
                return null;
            }
            const mapped = apiData.shows.map((show) => ({
                ...show,
                time: normalizeShowTime(show.time || ''),
                dataSource: 'api'
            }));
            return await this.attachHtmlDetails(mapped, date);
        } catch (error) {
            if (cellarHttp.isBlockedError(error)) throw error;
            this.missingApiDates.add(date);
            logger.warn(`API fetch failed for ${date}: ${error.message}`);
            return null;
        }
    }

    async attachHtmlDetails(apiShows, date) {
        try {
            // Throw on failure: an empty list has to mean the page lists no lineups
            const htmlShows = await this.scrapeVenueDate('newyork', date, { throwOnError: true });
            if (!htmlShows || !htmlShows.length) return apiShows;

            return mergeHtmlShows(apiShows, htmlShows);
        } catch (error) {
            if (cellarHttp.isBlockedError(error)) throw error;
            // The API never lists comedians, so these shows look like "lineup TBA". Report the
            // date so the caller can keep the lineups it already has.
            this.missingDetailDates.add(date);
            logger.warn(`Failed to merge HTML details for ${date}: ${error.message}`);
            return apiShows;
        }
    }

    /**
     * Scrape shows for a specific venue and date via HTML fallback
     */
    async scrapeVenueDate(venueCode, date, options = {}) {
        try {
            const response = await cellarHttp.request(() => axios.post(
                this.apiUrl,
                `action=cc_get_shows&json=${JSON.stringify({ date, venue: venueCode, type: 'lineup' })}`,
                {
                    headers: {
                        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
                        'User-Agent': cellarHttp.USER_AGENT,
                        Referer: 'https://www.comedycellar.com/new-york-line-up/'
                    },
                    timeout: 10000
                }
            ), { expect: 'json' });

            if (response.data && response.data.show && response.data.show.html) {
                const $ = cheerio.load(response.data.show.html);
                const shows = extractShowsFromHtml($, date, venueCode).map((show) => ({
                    ...show,
                    time: normalizeShowTime(show.time || ''),
                    dataSource: show.dataSource || 'web_scraping'
                }));
                if (config.scraping && config.scraping.enrichReservationAlmost) {
                    await markAlmostSoldOutFromReservation(shows);
                }
                return shows;
            }
            // A non-JSON body (e.g. an HTML error/challenge page) is a failure, not an empty day
            if (options.throwOnError && (!response.data || typeof response.data !== 'object')) {
                throw new Error('Unexpected non-JSON lineup response');
            }
            return [];
        } catch (error) {
            if (cellarHttp.isBlockedError(error)) throw error;
            logger.warn(`Error scraping venue ${venueCode} on ${date}: ${error.message}`);
            if (options.throwOnError) throw error;
            return [];
        }
    }
}

ComprehensiveComedyCellarScraper.isUpcomingShow = isUpcomingShow;
ComprehensiveComedyCellarScraper.addDaysToYMD = addDaysToYMD;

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
