/**
 * Scraper windowing tests
 *
 * Tiered refresh depends on scrapeAllUpcomingShows honouring a start offset. The subtle
 * failure mode this guards is the empty-day abort: it used to seed from *today*, so any
 * window starting more than maxEmptyDays out would bail before its first request.
 */
jest.mock('../utils/logger', () => ({
    child: () => ({
        info: jest.fn(),
        error: jest.fn(),
        debug: jest.fn(),
        warn: jest.fn()
    })
}));

jest.mock('../config/default', () => ({
    scraping: {
        daysAhead: 90,
        maxEmptyDays: 21,
        concurrency: 5
    },
    api: { baseUrl: 'https://example.test', timeout: 1000, retryAttempts: 1 }
}));

const ComprehensiveComedyCellarScraper = require('../comprehensive-scraper');
const { addDaysToYMD } = require('../scraper/time');

// Mirror the scraper's own date math: take today's New York calendar date, then
// step calendar days. Adding days to the UTC instant instead lands on the
// previous New York day across the autumn DST fall-back when the suite runs in
// the first hour after midnight New York time, which made the far-window tests
// below flaky for roughly an hour a day in late October.
const nyDate = (offset) => {
    const todayNY = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/New_York',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).format(new Date());
    return addDaysToYMD(todayNY, offset);
};

describe('scrapeAllUpcomingShows windowing', () => {
    let scraper;
    let requestedDates;

    beforeEach(() => {
        scraper = new ComprehensiveComedyCellarScraper();
        requestedDates = [];

        // Record every date the scraper asks for; return nothing so the window is
        // exercised end-to-end without network access.
        scraper.fetchShowsFromApi = jest.fn(async (date) => {
            requestedDates.push(date);
            return [];
        });
        scraper.scrapeVenueDate = jest.fn(async () => []);
    });

    test('a default scrape starts at today', async () => {
        await scraper.scrapeAllUpcomingShows(3);

        expect(requestedDates).toContain(nyDate(0));
        expect(requestedDates).toContain(nyDate(3));
    });

    test('a windowed scrape skips days before startOffset', async () => {
        await scraper.scrapeAllUpcomingShows(14, { startOffset: 4 });

        expect(requestedDates).not.toContain(nyDate(0));
        expect(requestedDates).not.toContain(nyDate(3));
        expect(requestedDates).toContain(nyDate(4));
        expect(requestedDates).toContain(nyDate(14));
    });

    test('an empty far window measures the abort from the window start, not today', async () => {
        // Regression: the empty-day abort heuristic seeded `lastDateWithShows` from
        // *today*. A window starting at day 15 therefore burned 15 of its 21 allowed
        // empty days before making a single request, and bailed at ~day 22 — so a far
        // tier could never reach past day 22 no matter how wide its window.
        // Seeding from the first date in the window restores the intended semantics:
        // "stop after 21 consecutive empty days *within this scrape*".
        await scraper.scrapeAllUpcomingShows(60, { startOffset: 15 });

        expect(requestedDates).toContain(nyDate(15));
        expect(requestedDates).toContain(nyDate(30)); // old code aborted before here
        expect(requestedDates.length).toBeGreaterThan(15);
    });

    test('a far window covers its whole range when shows are being found', async () => {
        scraper.fetchShowsFromApi = jest.fn(async (date) => {
            requestedDates.push(date);
            return [{ id: date, date, time: '8:00 pm', location: 'Comedy Cellar', venue: 'macdougal' }];
        });

        await scraper.scrapeAllUpcomingShows(40, { startOffset: 15 });

        expect(requestedDates).toContain(nyDate(15));
        expect(requestedDates).toContain(nyDate(40));
        expect(requestedDates).toHaveLength(26); // days 15..40 inclusive
    });

    test('the result reports the window it covered', async () => {
        const result = await scraper.scrapeAllUpcomingShows(14, { startOffset: 4 });

        expect(result.window).toEqual({ startOffset: 4, daysAhead: 14 });
        expect(result.dateRange.start).toBe(nyDate(4));
    });

    test('an inverted window returns empty rather than throwing', async () => {
        const result = await scraper.scrapeAllUpcomingShows(3, { startOffset: 10 });

        expect(result.shows).toEqual([]);
        expect(requestedDates).toEqual([]);
    });
});
