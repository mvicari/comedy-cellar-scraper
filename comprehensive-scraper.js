const axios = require('axios');
const cheerio = require('cheerio');

// Modularized helpers
const { convertTo24Hour, compareShowTimes, normalizeShowTime, addDaysToYMD } = require('./scraper/time');
const { extractShowsFromHtml } = require('./scraper/parsing');
const { markAlmostSoldOutFromReservation } = require('./scraper/reservation');
const { removeDuplicates } = require('./scraper/dedupe');
const ComedyCellarAPIClient = require('./lib/ComedyCellarAPIClient');
const { VENUE_NAMES, getVenueCode } = require('./constants/venues');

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
            delayMs: 100,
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

            if (dates.length === 0) {
                logger.warn(`Empty scrape window (startOffset=${startOffset}, daysAhead=${daysAhead})`);
                return {
                    shows: [],
                    venues: {},
                    lastUpdated: new Date().toISOString(),
                    failedDates: [],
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

            // Optimized bounded concurrency runner with adaptive rate limiting
            // Cap at 10 to avoid overwhelming the server
            const limit = Math.max(1, Math.min(Number(config.scraping.concurrency || 5), 10));
            const baseDelayMs = Math.max(50, Number(config.scraping.delayMs || 100)); // Minimum 50ms delay
            let idx = 0;
            let consecutiveErrors = 0;
            const maxConsecutiveErrors = 5;
            let adaptiveDelay = baseDelayMs;

            const runWorker = async () => {
                while (idx < dates.length) {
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

                            // Success: reduce adaptive delay slightly (but not below base)
                            consecutiveErrors = 0;
                            adaptiveDelay = Math.max(baseDelayMs, adaptiveDelay * 0.9);
                        }
                    } catch (error) {
                        logger.warn(`Error collecting shows for ${date}: ${error.message}`);
                        failedDates.add(date);
                        consecutiveErrors++;

                        // Exponential backoff on error
                        if (consecutiveErrors >= maxConsecutiveErrors) {
                            const backoffMultiplier = Math.pow(2, consecutiveErrors - maxConsecutiveErrors);
                            const backoffMs = Math.min(5000, adaptiveDelay * backoffMultiplier);
                            logger.warn(`Too many consecutive errors (${consecutiveErrors}), backing off for ${backoffMs}ms`);
                            await new Promise((resolve) => setTimeout(resolve, backoffMs));
                        }

                        // Increase adaptive delay
                        adaptiveDelay = Math.min(2000, adaptiveDelay * 1.2);
                    } finally {
                        // Apply adaptive delay with jitter to prevent thundering herd
                        const jitter = Math.random() * 0.3 * adaptiveDelay; // 0-30% jitter
                        const actualDelay = Math.floor(adaptiveDelay + jitter);
                        if (actualDelay > 0) {
                            await new Promise((resolve) => setTimeout(resolve, actualDelay));
                        }
                    }
                }
            };

            const workers = Array.from({ length: limit }, () => runWorker());
            await Promise.all(workers);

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
            logger.warn(`API fetch failed for ${date}: ${error.message}`);
            return null;
        }
    }

    async attachHtmlDetails(apiShows, date) {
        try {
            const htmlShows = await this.scrapeVenueDate('newyork', date);
            if (!htmlShows || !htmlShows.length) return apiShows;

            const apiByTimestamp = new Map();
            const apiByReservation = new Map();
            for (const show of apiShows) {
                if (show.timestamp) apiByTimestamp.set(String(show.timestamp), show);
                if (show.reservationUrl) apiByReservation.set(show.reservationUrl, show);
            }

            const usedHtml = new Set();
            // API shows already claimed by an HTML show. The fuzzy venue+time fallback must
            // skip these, otherwise two same-time shows at one venue (FBPC Bar + Lounge) both
            // merge into the first API show and the second gets no lineup.
            const matchedApi = new Set();
            for (const htmlShow of htmlShows) {
                const timestampKey = htmlShow.timestamp ? String(htmlShow.timestamp) : null;
                let match = timestampKey ? apiByTimestamp.get(timestampKey) : null;
                if (!match && htmlShow.reservationUrl) {
                    match = apiByReservation.get(htmlShow.reservationUrl);
                }
                // Fallback: try to match by Venue + Time (within a few minutes) if ID/URL match failed
                if (!match) {
                    // Convert HTML time to comparable 24h time
                    const htmlTime24 = convertTo24Hour(htmlShow.time);

                    for (const apiShow of apiShows) {
                        // Skip if already matched
                        if (matchedApi.has(apiShow)) {
                            continue;
                        }

                        // Check venue match (simple check on cityCode/venue code)
                        if (apiShow.venue !== htmlShow.venue) {
                            continue;
                        }
                        // Same venue but a different room (FBPC 'bar' vs 'lounge')
                        if (apiShow.roomId && htmlShow.roomId && String(apiShow.roomId) !== String(htmlShow.roomId)) {
                            continue;
                        }

                        // Check time match (exact string or within 5 mins)
                        if (apiShow.time === htmlShow.time) {
                            match = apiShow;
                            break;
                        }

                        // Fuzzy time check
                        const apiTime24 = convertTo24Hour(apiShow.time);
                        if (htmlTime24 && apiTime24) {
                            // Compare HH:MM
                            const [h1, m1] = htmlTime24.split(':').map(Number);
                            const [h2, m2] = apiTime24.split(':').map(Number);

                            // Handle midnight wrapping if needed, but usually shows are on same "date" logic
                            if (h1 === h2 && Math.abs(m1 - m2) <= 5) {
                                match = apiShow;
                                logger.debug(`Fuzzy matched show: API ${apiShow.time} vs HTML ${htmlShow.time}`);
                                break;
                            }
                        }
                    }
                }

                if (match) {
                    // Prefer HTML location if it's more specific (e.g. includes room name),
                    // but never adopt one that contradicts the API show's venue
                    // (e.g. a MacDougal label landing on a Village Underground show)
                    if (htmlShow.location && (!match.location || (htmlShow.location.length > match.location.length))) {
                        if (!match.venue || getVenueCode(htmlShow.location) === match.venue) {
                            match.location = htmlShow.location;
                        }
                    }
                    if (!match.city && htmlShow.city) match.city = htmlShow.city;
                    if (!match.cityCode && htmlShow.cityCode) match.cityCode = htmlShow.cityCode;
                    if (!match.roomId && htmlShow.roomId) match.roomId = htmlShow.roomId;
                    if (!match.forwardUrl && htmlShow.forwardUrl) match.forwardUrl = htmlShow.forwardUrl;
                    // Merge comedians: if API has none, use HTML.
                    // If API has some but HTML has more, assume HTML is fresher.
                    // This fixes cases where API has just 1 or 0 comedians but HTML has the full lineup.
                    if (
                        !Array.isArray(match.comedians) ||
                        !match.comedians.length ||
                        (htmlShow.comedians && htmlShow.comedians.length > match.comedians.length)
                    ) {
                        match.comedians = htmlShow.comedians || [];
                    } else if (
                        Array.isArray(match.comedians) &&
                        Array.isArray(htmlShow.comedians) &&
                        match.comedians.length === htmlShow.comedians.length
                    ) {
                        // Same number of comedians - merge bio and website data from HTML into API comedians
                        // This handles cases where API has comedians but missing bios or websites
                        match.comedians = match.comedians.map((apiComedian, idx) => {
                            const htmlComedian = htmlShow.comedians[idx];
                            if (htmlComedian) {
                                const merged = { ...apiComedian };
                                if (!merged.bio && htmlComedian.bio) {
                                    merged.bio = htmlComedian.bio;
                                }
                                if (!merged.website && htmlComedian.website) {
                                    merged.website = htmlComedian.website;
                                }
                                return merged;
                            }
                            return apiComedian;
                        });
                    }
                    if (!match.showDescription && htmlShow.showDescription) {
                        match.showDescription = htmlShow.showDescription;
                    }
                    if (!match.showTitle && htmlShow.showTitle) {
                        match.showTitle = htmlShow.showTitle;
                        match.isSpecialShow = true;
                    }
                    if (htmlShow.almostSoldOut && !match.almostSoldOut) match.almostSoldOut = true;
                    if (!match.reservationUrl && htmlShow.reservationUrl) {
                        match.reservationUrl = htmlShow.reservationUrl;
                    }
                    if (!match.timestamp && htmlShow.timestamp) match.timestamp = htmlShow.timestamp;
                    usedHtml.add(htmlShow);
                    matchedApi.add(match);
                }
            }

            const extras = htmlShows
                .filter((htmlShow) => !usedHtml.has(htmlShow))
                .map((htmlShow) => ({
                    ...htmlShow,
                    time: normalizeShowTime(htmlShow.time || ''),
                    dataSource: htmlShow.dataSource || 'web_scraping'
                }));

            return apiShows.concat(extras);
        } catch (error) {
            logger.warn(`Failed to merge HTML details for ${date}: ${error.message}`);
            return apiShows;
        }
    }

    /**
     * Scrape shows for a specific venue and date via HTML fallback
     */
    async scrapeVenueDate(venueCode, date, options = {}) {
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
