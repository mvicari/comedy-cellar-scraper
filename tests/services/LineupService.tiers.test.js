/**
 * Tiered refresh tests
 *
 * The Cellar publishes regular lineups only ~2 days ahead, so the refresh is split into
 * near/mid/far windows. These tests pin the two things that make that safe:
 *   1. a windowed scrape asks the scraper for the right day range
 *   2. merging a window back into state replaces only that window and preserves the rest
 */
const LineupService = require('../../services/LineupService');

jest.mock('fs', () => ({
    promises: {
        readFile: jest.fn().mockRejectedValue({ code: 'ENOENT' }),
        writeFile: jest.fn().mockResolvedValue(),
        rename: jest.fn().mockResolvedValue(),
        mkdir: jest.fn().mockResolvedValue()
    }
}));

jest.mock('../../comprehensive-scraper');
jest.mock('../../lib/ComedyCellarAPIClient');
jest.mock('../../lib/cellarHttp', () => ({
    getCooldown: jest.fn(() => ({ active: false, until: null, level: 0, reason: null }))
}));
jest.mock('../../utils/logger', () => ({
    child: () => ({
        info: jest.fn(),
        error: jest.fn(),
        debug: jest.fn(),
        warn: jest.fn()
    })
}));
jest.mock('../../config/default', () => ({
    cache: { timeSeconds: 300 },
    scraping: {
        daysAhead: 90,
        tiers: {
            near: { startOffset: 0, daysAhead: 3 },
            mid: { startOffset: 4, daysAhead: 14 },
            far: { startOffset: 15, daysAhead: 90 }
        }
    }
}));

const ComprehensiveComedyCellarScraper = require('../../comprehensive-scraper');

describe('LineupService tiered refresh', () => {
    let service;
    let mockScraperInstance;

    /** Build a show on the date N days from today (New York). */
    const showOnOffset = (offset, id) => ({
        id,
        date: service.nyDateString(offset),
        displayDate: service.nyDateString(offset),
        time: '8:00 pm',
        venue: 'macdougal'
    });

    beforeEach(() => {
        jest.clearAllMocks();

        mockScraperInstance = {
            scrapeAllUpcomingShows: jest.fn().mockResolvedValue({ shows: [], venues: {} })
        };
        ComprehensiveComedyCellarScraper.mockImplementation(() => mockScraperInstance);

        service = new LineupService({});
    });

    describe('window plumbing', () => {
        test('a full refresh asks for the whole horizon starting at day 0', async () => {
            await service.refreshLineup();

            expect(mockScraperInstance.scrapeAllUpcomingShows)
                .toHaveBeenCalledWith(90, { startOffset: 0 });
        });

        test('a tier refresh asks only for its own window', async () => {
            await service.refreshLineup({ startOffset: 4, daysAhead: 14 });

            expect(mockScraperInstance.scrapeAllUpcomingShows)
                .toHaveBeenCalledWith(14, { startOffset: 4 });
        });

        test('windowDateBounds converts day offsets to inclusive date bounds', () => {
            const { start, end } = service.windowDateBounds({ startOffset: 4, daysAhead: 14 });

            expect(start).toBe(service.nyDateString(4));
            expect(end).toBe(service.nyDateString(14));
            expect(start < end).toBe(true);
        });
    });

    describe('merge semantics', () => {
        test('a partial refresh replaces its window and preserves shows outside it', async () => {
            service.state.data = {
                shows: [
                    showOnOffset(1, 'near-old'),
                    showOnOffset(8, 'mid-old'),
                    showOnOffset(40, 'far-old')
                ]
            };

            mockScraperInstance.scrapeAllUpcomingShows.mockResolvedValue({
                shows: [showOnOffset(8, 'mid-new')],
                venues: {}
            });

            const result = await service.refreshLineup({ startOffset: 4, daysAhead: 14 });
            const ids = result.shows.map(s => s.id);

            expect(ids).toContain('near-old'); // before the window — untouched
            expect(ids).toContain('far-old');  // after the window — untouched
            expect(ids).toContain('mid-new');  // inside the window — refreshed
            expect(ids).not.toContain('mid-old'); // inside the window — replaced
        });

        test('shows that disappear from a refreshed window are dropped', async () => {
            service.state.data = {
                shows: [showOnOffset(1, 'cancelled'), showOnOffset(2, 'still-on')]
            };

            mockScraperInstance.scrapeAllUpcomingShows.mockResolvedValue({
                shows: [showOnOffset(2, 'still-on')],
                venues: {}
            });

            const result = await service.refreshLineup({ startOffset: 0, daysAhead: 3 });
            const ids = result.shows.map(s => s.id);

            expect(ids).toEqual(['still-on']);
        });

        test('merged output stays sorted by date', async () => {
            service.state.data = {
                shows: [showOnOffset(40, 'far'), showOnOffset(20, 'mid-far')]
            };

            mockScraperInstance.scrapeAllUpcomingShows.mockResolvedValue({
                shows: [showOnOffset(1, 'near')],
                venues: {}
            });

            const result = await service.refreshLineup({ startOffset: 0, daysAhead: 3 });
            const dates = result.shows.map(s => s.displayDate);

            expect([...dates].sort()).toEqual(dates);
        });

        test('a full refresh replaces state wholesale rather than merging', async () => {
            service.state.data = { shows: [showOnOffset(40, 'stale-far')] };

            mockScraperInstance.scrapeAllUpcomingShows.mockResolvedValue({
                shows: [showOnOffset(1, 'fresh')],
                venues: {}
            });

            const result = await service.refreshLineup();

            expect(result.shows.map(s => s.id)).toEqual(['fresh']);
        });
    });

    describe('integration with failed-date preservation', () => {
        test('a date that failed inside the window keeps its previous shows', async () => {
            const failedDate = service.nyDateString(1);
            service.state.data = {
                shows: [showOnOffset(0, 'old-today'), showOnOffset(1, 'old-tomorrow'), showOnOffset(20, 'far')]
            };
            mockScraperInstance.scrapeAllUpcomingShows.mockResolvedValue({
                shows: [showOnOffset(0, 'new-today')],
                venues: {},
                failedDates: [failedDate]
            });

            const result = await service.refreshLineup({ startOffset: 0, daysAhead: 3 });

            // today replaced, tomorrow (failed) carried over, far tier untouched
            expect(result.shows.map(s => s.id)).toEqual(['new-today', 'old-tomorrow', 'far']);
        });

        test('an empty window result leaves state untouched', async () => {
            service.state.data = { shows: [showOnOffset(0, 'today'), showOnOffset(20, 'far')] };
            mockScraperInstance.scrapeAllUpcomingShows.mockResolvedValue({ shows: [], venues: {}, failedDates: [] });

            await expect(service.refreshLineup({ startOffset: 0, daysAhead: 3 })).resolves.toBeNull();
            expect(service.state.data.shows.map(s => s.id)).toEqual(['today', 'far']);
        });

        test('merged shows on one date sort by clock time, not as text', async () => {
            const at = (time, id) => ({ ...showOnOffset(0, id), time });
            service.state.data = { shows: [showOnOffset(20, 'far')] };
            mockScraperInstance.scrapeAllUpcomingShows.mockResolvedValue({
                shows: [at('10:00 pm', 'ten'), at('7:00 pm', 'seven'), at('12:30 am', 'late')],
                venues: {}
            });

            const result = await service.refreshLineup({ startOffset: 0, daysAhead: 3 });

            expect(result.shows.map(s => s.id)).toEqual(['seven', 'ten', 'late', 'far']);
        });

        test('scheduled tier refreshes do not use up the request-triggered cooldown', async () => {
            await service.refreshLineup({ startOffset: 0, daysAhead: 3 });
            expect(service.lastRefreshAttemptAt).toBeNull();
        });
    });

    describe('concurrency', () => {
        test('identical windows in flight are deduped into one scrape', async () => {
            mockScraperInstance.scrapeAllUpcomingShows.mockImplementation(() =>
                new Promise(resolve => setTimeout(() => resolve({ shows: [] }), 30))
            );

            await Promise.all([
                service.refreshLineup({ startOffset: 0, daysAhead: 3 }),
                service.refreshLineup({ startOffset: 0, daysAhead: 3 })
            ]);

            expect(mockScraperInstance.scrapeAllUpcomingShows).toHaveBeenCalledTimes(1);
        });

        test('different windows both run, serialized rather than overlapping', async () => {
            let active = 0;
            let maxActive = 0;

            mockScraperInstance.scrapeAllUpcomingShows.mockImplementation(() => {
                active++;
                maxActive = Math.max(maxActive, active);
                return new Promise(resolve => setTimeout(() => {
                    active--;
                    resolve({ shows: [] });
                }, 20));
            });

            await Promise.all([
                service.refreshLineup({ startOffset: 0, daysAhead: 3 }),
                service.refreshLineup({ startOffset: 4, daysAhead: 14 }),
                service.refreshLineup({ startOffset: 15, daysAhead: 90 })
            ]);

            expect(mockScraperInstance.scrapeAllUpcomingShows).toHaveBeenCalledTimes(3);
            expect(maxActive).toBe(1);
        });

        test('a scrape failure resolves null and leaves prior state intact', async () => {
            service.state.data = { shows: [showOnOffset(1, 'existing')] };

            mockScraperInstance.scrapeAllUpcomingShows
                .mockRejectedValueOnce(new Error('scrape exploded'));

            const result = await service.refreshLineup({ startOffset: 0, daysAhead: 3 });

            expect(result).toBeNull();
            expect(service.state.data.shows.map(s => s.id)).toEqual(['existing']);
        });

        test('a throwing refresh does not wedge the queue for later tiers', async () => {
            // scrapeLineupData swallows scraper errors, so throw from it directly to
            // exercise the rejection path through the serializing chain.
            jest.spyOn(service, 'scrapeLineupData')
                .mockRejectedValueOnce(new Error('boom'))
                .mockResolvedValue({ shows: [], venues: {} });

            await expect(service.refreshLineup({ startOffset: 0, daysAhead: 3 }))
                .rejects.toThrow('boom');

            // The queue must still process the next tier.
            await expect(service.refreshLineup({ startOffset: 4, daysAhead: 14 }))
                .resolves.not.toThrow();
            expect(service.scrapeLineupData).toHaveBeenCalledTimes(2);
        });

        test('a completed refresh is not left in the pending map', async () => {
            await service.refreshLineup({ startOffset: 0, daysAhead: 3 });
            expect(service.pendingRefreshes.size).toBe(0);
        });
    });
});

describe('cooldown', () => {
    const cellarHttp = require('../../lib/cellarHttp');
    const cooldown = { active: true, until: '2099-01-01T00:00:00.000Z', level: 1, reason: 'HTTP 429' };

    test('a refresh during a cooldown does not scrape and leaves state untouched', async () => {
        const service = new LineupService({});
        await service.stateLoaded;
        const before = { shows: [{ date: '2099-01-01', time: '8:00 pm', location: 'MacDougal Street' }] };
        service.state.data = before;
        service.scraper.scrapeAllUpcomingShows = jest.fn();
        cellarHttp.getCooldown.mockReturnValueOnce(cooldown);

        await expect(service.refreshLineup({ startOffset: 0, daysAhead: 3 })).resolves.toBeNull();

        expect(service.scraper.scrapeAllUpcomingShows).not.toHaveBeenCalled();
        expect(service.state.data).toBe(before);
        expect(service.pendingRefreshes.size).toBe(0);
    });

    test('getStats reports the cooldown', () => {
        const service = new LineupService({});
        cellarHttp.getCooldown.mockReturnValueOnce(cooldown);

        expect(service.getStats().outbound).toEqual({ cooldown });
    });
});
