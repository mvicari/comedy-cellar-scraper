const { getVenueCode } = require('../constants/venues');
const { convertTo24Hour, normalizeShowTime } = require('./time');
const { createLogger } = require('../utils/logger-factory');

const logger = createLogger('Scraper');

const MAX_TIME_DIFFERENCE_MINUTES = 5;

function minutesOfDay(time12h) {
    const time24 = convertTo24Hour(time12h);
    if (!time24) return null;
    const [hours, minutes] = time24.split(':').map(Number);
    return hours * 60 + minutes;
}

/**
 * Whether two shows have clearly different start times. Unknown times never contradict.
 */
function timesContradict(showA, showB) {
    const a = minutesOfDay(showA.time);
    const b = minutesOfDay(showB.time);
    return a !== null && b !== null && Math.abs(a - b) > MAX_TIME_DIFFERENCE_MINUTES;
}

function titlesMatch(titleA, titleB) {
    const [a, b] = [titleA, titleB].map((title) => (title || '').toLowerCase().replace(/[^a-z0-9]/g, ''));
    return a.length > 4 && b.length > 4 && (a.includes(b) || b.includes(a));
}

/**
 * Find the API show for a page show whose venue is unknown: the one at that time with the same
 * title, or else the only one at that time, provided it has no title of its own.
 */
function findByTimeAndTitle(htmlShow, apiShows) {
    const time = minutesOfDay(htmlShow.time);
    if (time === null) return null;
    const near = apiShows.filter((show) => minutesOfDay(show.time) !== null && !timesContradict(show, htmlShow));
    const titled = near.find((show) => titlesMatch(show.showTitle, htmlShow.showTitle));
    if (titled) return titled;

    const exact = near.filter((show) => minutesOfDay(show.time) === time);
    const candidates = exact.length ? exact : near;
    return candidates.length === 1 && !candidates[0].showTitle ? candidates[0] : null;
}

/**
 * Merge shows parsed from the lineup page into the API's shows for the same date.
 * Matches by timestamp, then reservation URL, then venue + time (within 5 minutes).
 * The page's timestamps are sometimes hours off (New York time encoded as UTC), which can land
 * on another show, so a timestamp or URL match only counts when the start times agree.
 * Specials often name no venue (`venueGuessed`). Those match by time and title, after the others.
 *
 * @param {Array<Object>} apiShows - Updated in place
 * @param {Array<Object>} htmlShows
 * @returns {Array<Object>} The API shows, followed by page shows that matched none of them
 */
function mergeHtmlShows(apiShows, htmlShows) {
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
    const venueKnownFirst = [...htmlShows].sort((a, b) => Number(!!a.venueGuessed) - Number(!!b.venueGuessed));
    for (const htmlShow of venueKnownFirst) {
        const timestampKey = htmlShow.timestamp ? String(htmlShow.timestamp) : null;
        let match = timestampKey ? apiByTimestamp.get(timestampKey) : null;
        if (!match && htmlShow.reservationUrl) {
            match = apiByReservation.get(htmlShow.reservationUrl);
        }
        if (match && timesContradict(match, htmlShow)) {
            logger.debug(`Ignoring ID match: API ${match.time} vs HTML ${htmlShow.time}`);
            match = null;
        }
        if (!match && htmlShow.venueGuessed) {
            match = findByTimeAndTitle(htmlShow, apiShows.filter((show) => !matchedApi.has(show)));
        } else if (!match) {
            // Fallback: try to match by Venue + Time (within a few minutes) if ID/URL match failed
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
                match.comedians = match.comedians.map((apiComedian) => {
                    const htmlComedian = htmlShow.comedians.find(({ name }) => name === apiComedian.name);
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
}

module.exports = { mergeHtmlShows };
