/**
 * A block while several dates are in flight: the scrape stops handing out dates, keeps what
 * the in-flight workers still return, and accounts for every other date in failedDates so
 * the caller never wipes a lineup it did not manage to refresh. The main orchestration
 * suite runs with one worker, which cannot exercise this.
 */
jest.mock('axios');
jest.mock('../lib/ComedyCellarAPIClient', () => jest.fn().mockImplementation(() => ({
    getShowsForDate: jest.fn()
})));
jest.mock('../scraper/reservation', () => ({
    markAlmostSoldOutFromReservation: jest.fn(async () => undefined)
}));
jest.mock('../lib/cellarHttp', () => ({
    USER_AGENT: 'test-agent',
    request: jest.fn(send => send()),
    isBlockedError: error => Boolean(error && error.isCellarBlocked)
}));
jest.mock('../utils/logger-factory', () => ({
    createLogger: () => ({ debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() })
}));
jest.mock('../config/default', () => ({
    scraping: { daysAhead: 7, concurrency: 3, enrichReservationAlmost: false }
}));

const ComprehensiveComedyCellarScraper = require('../comprehensive-scraper');

const deferred = () => {
    const d = {};
    d.promise = new Promise((resolve, reject) => { d.resolve = resolve; d.reject = reject; });
    return d;
};

describe('scrapeAllUpcomingShows with several workers', () => {
    test('a block with other dates in flight keeps their shows and fails every remaining date', async () => {
        const scraper = new ComprehensiveComedyCellarScraper();
        const today = new Intl.DateTimeFormat('en-CA', {
            timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit'
        }).format(new Date());
        // Seven days ahead plus the extra late-show day: eight dates, three of them in flight at once
        const window = Array.from({ length: 8 }, (_, i) => ComprehensiveComedyCellarScraper.addDaysToYMD(today, i));

        const pending = new Map(window.map(date => [date, deferred()]));
        scraper.fetchShowsFromApi = jest.fn(date => pending.get(date).promise);
        scraper.scrapeVenueDate = jest.fn(async () => []);
        // displayDate is part of the de-duplication key, so shows on different dates need their own
        const showOn = date => ({ date, displayDate: date, time: '11:59 pm', location: 'Comedy Cellar', cityCode: 'macdougal' });

        const scrape = scraper.scrapeAllUpcomingShows(7);

        // The first three dates are in flight; the first one is blocked while the others are still pending.
        expect(scraper.fetchShowsFromApi.mock.calls.map(([date]) => date)).toEqual(window.slice(0, 3));
        pending.get(window[0]).reject(Object.assign(new Error('blocked'), { isCellarBlocked: true }));
        await new Promise(resolve => setImmediate(resolve));
        pending.get(window[1]).resolve([showOn(window[1])]);
        pending.get(window[2]).resolve([showOn(window[2])]);

        const result = await scrape;

        expect(scraper.fetchShowsFromApi).toHaveBeenCalledTimes(3);
        expect(scraper.scrapeVenueDate).not.toHaveBeenCalled();
        expect(result.shows.map(show => show.date)).toEqual([window[1], window[2]]);
        expect(result.failedDates).toEqual([window[0], ...window.slice(3)]);

        const covered = new Set([...result.shows.map(show => show.date), ...result.failedDates]);
        expect([...covered].sort()).toEqual(window);
    });
});
