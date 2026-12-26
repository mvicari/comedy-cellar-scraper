const axios = require('axios');
const { markAlmostSoldOutFromReservation } = require('../scraper/reservation');
const cellarHttp = require('../lib/cellarHttp');

const mockGetShowsForDate = jest.fn();

jest.mock('axios');
jest.mock('../lib/ComedyCellarAPIClient', () => jest.fn().mockImplementation(() => ({
    getShowsForDate: mockGetShowsForDate
})));
jest.mock('../scraper/reservation', () => ({
    markAlmostSoldOutFromReservation: jest.fn(async () => undefined)
}));
jest.mock('../lib/cellarHttp', () => ({
    USER_AGENT: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36',
    request: jest.fn(send => send()),
    isBlockedError: error => Boolean(error && error.isCellarBlocked)
}));
jest.mock('../utils/logger-factory', () => ({
    createLogger: () => ({
        debug: jest.fn(),
        info: jest.fn(),
        warn: jest.fn(),
        error: jest.fn()
    })
}));
jest.mock('../config/default', () => ({
    scraping: {
        daysAhead: 2,
        concurrency: 1,
        enrichReservationAlmost: true
    }
}));

const ComprehensiveComedyCellarScraper = require('../comprehensive-scraper');

describe('ComprehensiveComedyCellarScraper orchestration', () => {
    let scraper;

    beforeEach(() => {
        jest.clearAllMocks();
        scraper = new ComprehensiveComedyCellarScraper();
    });

    describe('fetchShowsFromApi', () => {
        test('normalizes API shows and attaches HTML detail data', async () => {
            mockGetShowsForDate.mockResolvedValue({
                shows: [{ id: 1, time: '8:02 pm' }]
            });
            scraper.attachHtmlDetails = jest.fn(async shows => shows);

            await expect(scraper.fetchShowsFromApi('2026-08-03')).resolves.toEqual([
                { id: 1, time: '8:00 pm', dataSource: 'api' }
            ]);
            expect(scraper.attachHtmlDetails).toHaveBeenCalledWith([
                { id: 1, time: '8:00 pm', dataSource: 'api' }
            ], '2026-08-03');
        });

        test.each([null, {}, { shows: [] }])('returns null for unusable API data %#', async data => {
            mockGetShowsForDate.mockResolvedValue(data);
            await expect(scraper.fetchShowsFromApi('2026-08-03')).resolves.toBeNull();
        });

        test('returns null when the API client rejects', async () => {
            mockGetShowsForDate.mockRejectedValue(new Error('network unavailable'));
            await expect(scraper.fetchShowsFromApi('2026-08-03')).resolves.toBeNull();
        });

        test('rethrows a block from the API client', async () => {
            const blocked = Object.assign(new Error('blocked'), { isCellarBlocked: true });
            mockGetShowsForDate.mockRejectedValue(blocked);

            await expect(scraper.fetchShowsFromApi('2026-08-03')).rejects.toBe(blocked);
        });
    });

    describe('attachHtmlDetails', () => {
        test('merges a timestamp match and appends unmatched HTML shows', async () => {
            const apiShows = [{
                timestamp: 100,
                venue: 'macdougal',
                time: '8:00 pm',
                location: 'Cellar',
                comedians: [{ name: 'A' }]
            }];
            scraper.scrapeVenueDate = jest.fn().mockResolvedValue([
                {
                    timestamp: 100,
                    venue: 'macdougal',
                    time: '8:00 pm',
                    location: 'Comedy Cellar (MacDougal St)',
                    city: 'New York',
                    cityCode: 'nyc',
                    roomId: 'room-1',
                    forwardUrl: '/forward',
                    comedians: [{ name: 'A', bio: 'Bio', website: 'https://a.example' }],
                    showDescription: 'Description',
                    showTitle: 'Special',
                    almostSoldOut: true,
                    reservationUrl: '/reserve'
                },
                {
                    timestamp: 200,
                    venue: 'villageunderground',
                    time: '9:03 pm',
                    comedians: []
                }
            ]);

            const result = await scraper.attachHtmlDetails(apiShows, '2026-08-03');

            expect(result).toHaveLength(2);
            expect(result[0]).toMatchObject({
                location: 'Comedy Cellar (MacDougal St)',
                city: 'New York',
                cityCode: 'nyc',
                roomId: 'room-1',
                forwardUrl: '/forward',
                showDescription: 'Description',
                showTitle: 'Special',
                isSpecialShow: true,
                almostSoldOut: true,
                reservationUrl: '/reserve'
            });
            expect(result[0].comedians[0]).toEqual({
                name: 'A',
                bio: 'Bio',
                website: 'https://a.example'
            });
            expect(result[1]).toMatchObject({
                timestamp: 200,
                time: '9:00 pm',
                dataSource: 'web_scraping'
            });
        });

        test('uses richer HTML comedian arrays and fuzzy venue/time matching', async () => {
            const apiShows = [{
                venue: 'macdougal',
                time: '10:00 pm',
                comedians: [{ name: 'A' }]
            }];
            scraper.scrapeVenueDate = jest.fn().mockResolvedValue([{
                venue: 'macdougal',
                time: '10:04 pm',
                location: 'Comedy Cellar (MacDougal St)',
                comedians: [{ name: 'A' }, { name: 'B' }]
            }]);

            const result = await scraper.attachHtmlDetails(apiShows, '2026-08-03');
            expect(result).toHaveLength(1);
            expect(result[0].comedians).toEqual([{ name: 'A' }, { name: 'B' }]);
        });

        test('does not copy a more specific but contradictory venue label', async () => {
            const apiShows = [{
                reservationUrl: '/same',
                venue: 'villageunderground',
                location: 'VU',
                time: '8:00 pm',
                comedians: []
            }];
            scraper.scrapeVenueDate = jest.fn().mockResolvedValue([{
                reservationUrl: '/same',
                venue: 'macdougal',
                location: 'Comedy Cellar (MacDougal St)',
                time: '8:00 pm',
                comedians: []
            }]);

            const result = await scraper.attachHtmlDetails(apiShows, '2026-08-03');
            expect(result[0].location).toBe('VU');
        });

        test('fuzzy matching never merges two HTML shows into one API show (FBPC Bar + Lounge)', async () => {
            const apiShows = [
                { venue: 'fatblackpussycat', roomId: 'bar', time: '9:00 pm', comedians: [] },
                { venue: 'fatblackpussycat', roomId: 'lounge', time: '9:00 pm', comedians: [] }
            ];
            // Lounge listed first, no timestamps: previously it fuzzy-matched the Bar show and
            // the Bar HTML show then matched it again, leaving the Lounge API show empty
            scraper.scrapeVenueDate = jest.fn().mockResolvedValue([
                { venue: 'fatblackpussycat', roomId: 'lounge', time: '9:00 pm', comedians: [{ name: 'Lounge Act' }] },
                { venue: 'fatblackpussycat', time: '9:00 pm', comedians: [{ name: 'Bar Act' }] }
            ]);

            const result = await scraper.attachHtmlDetails(apiShows, '2026-08-03');
            expect(result).toHaveLength(2);
            expect(result[0].comedians).toEqual([{ name: 'Bar Act' }]);
            expect(result[1].comedians).toEqual([{ name: 'Lounge Act' }]);
        });

        test('ignores a page timestamp that belongs to a show at another time', async () => {
            // Seen live: the page's IDs were 5 hours behind, so 11 pm carried the 6 pm show's ID
            const early = { name: 'Early Act' };
            const late = { name: 'Late Act', bio: 'Late bio', website: 'https://late.example' };
            const apiShows = [
                { timestamp: 1798326000, venue: 'villageunderground', time: '6:00 pm', comedians: [] },
                { timestamp: 1798344000, venue: 'fatblackpussycat', time: '11:00 pm', comedians: [] }
            ];
            scraper.scrapeVenueDate = jest.fn().mockResolvedValue([
                { timestamp: 1798308000, venue: 'villageunderground', time: '6:00 pm', comedians: [early] },
                { timestamp: 1798326000, venue: 'fatblackpussycat', time: '11:00 pm', comedians: [late] }
            ]);

            const result = await scraper.attachHtmlDetails(apiShows, '2026-12-26');
            expect(result).toHaveLength(2);
            expect(result[0].comedians).toEqual([early]);
            expect(result[1].comedians).toEqual([late]);
        });

        test('matches a special without a venue by time and title', async () => {
            const apiShows = [
                { id: 1, venue: 'macdougal', time: '7:00 pm', showTitle: null, comedians: [] },
                { id: 2, venue: 'fatblackpussycat', time: '7:00 pm', showTitle: 'Sam Morril Work In Progress', comedians: [] },
                { id: 3, venue: 'villageunderground', time: '8:00 pm', showTitle: 'The Kickback!', comedians: [] },
                { id: 4, venue: 'villageunderground', time: '10:00 pm', showTitle: null, comedians: [] }
            ];
            const special = (time, showTitle, name) => ({
                time, showTitle, venue: 'macdougal', venueGuessed: true, comedians: [{ name }]
            });
            scraper.scrapeVenueDate = jest.fn().mockResolvedValue([
                special('7:00 pm', 'Sam Morril - Work in Progress', 'Sam Morril'),
                special('8:00 pm', 'The Advice Special', 'Matteo Lane'),
                special('10:00 pm', 'One-Off', 'Solo Act')
            ]);

            const result = await scraper.attachHtmlDetails(apiShows, '2027-01-07');
            const names = result.map(show => [show.id, show.venue, show.comedians.map(({ name }) => name)]);
            expect(names).toEqual([
                [1, 'macdougal', []],
                [2, 'fatblackpussycat', ['Sam Morril']],
                [3, 'villageunderground', []], // another special at the same time
                [4, 'villageunderground', ['Solo Act']], // the only show at that time
                [undefined, 'macdougal', ['Matteo Lane']]
            ]);
        });

        test('lets a page show with a known venue claim its API show before a guessed one', async () => {
            const apiShows = [{ id: 1, venue: 'macdougal', time: '7:00 pm', comedians: [] }];
            scraper.scrapeVenueDate = jest.fn().mockResolvedValue([
                { venue: 'macdougal', venueGuessed: true, time: '7:00 pm', showTitle: 'A Special', comedians: [{ name: 'Special' }] },
                { venue: 'macdougal', time: '7:00 pm', comedians: [{ name: 'Regular' }] }
            ]);

            const result = await scraper.attachHtmlDetails(apiShows, '2027-01-07');
            expect(result).toHaveLength(2);
            expect(result[0].comedians).toEqual([{ name: 'Regular' }]);
        });

        test('copies bios and websites by comedian name, not position', async () => {
            const apiShows = [{ timestamp: 100, time: '8:00 pm', comedians: [{ name: 'A' }, { name: 'B' }] }];
            scraper.scrapeVenueDate = jest.fn().mockResolvedValue([{
                timestamp: 100,
                time: '8:00 pm',
                comedians: [{ name: 'B', bio: 'B bio' }, { name: 'C', website: 'https://c.example' }]
            }]);

            const result = await scraper.attachHtmlDetails(apiShows, '2026-08-03');
            expect(result[0].comedians).toEqual([{ name: 'A' }, { name: 'B', bio: 'B bio' }]);
        });

        test('returns API data unchanged when HTML is empty or scraping rejects', async () => {
            const apiShows = [{ id: 1 }];
            scraper.scrapeVenueDate = jest.fn().mockResolvedValue([]);
            await expect(scraper.attachHtmlDetails(apiShows, '2026-08-03')).resolves.toBe(apiShows);

            scraper.scrapeVenueDate.mockRejectedValue(new Error('parse failure'));
            await expect(scraper.attachHtmlDetails(apiShows, '2026-08-03')).resolves.toBe(apiShows);
        });

        test('rethrows a block rather than returning half-merged API data', async () => {
            const blocked = Object.assign(new Error('blocked'), { isCellarBlocked: true });
            scraper.scrapeVenueDate = jest.fn().mockRejectedValue(blocked);

            await expect(scraper.attachHtmlDetails([{ id: 1 }], '2026-08-03')).rejects.toBe(blocked);
        });
    });

    describe('scrapeVenueDate', () => {
        test('posts the expected request, parses HTML, and enriches availability', async () => {
            axios.post.mockResolvedValue({
                data: {
                    show: {
                        html: `
                            <div class="row">
                                <div class="col-md-2 showtime">8:02 PM</div>
                                <div class="col-md-6">
                                    <a href="https://example.test/comic">Test Comic</a>
                                </div>
                                <div class="col-md-4">
                                    <a href="https://www.comedycellar.com/reservation/1">Reserve</a>
                                </div>
                            </div>
                        `
                    }
                }
            });

            const result = await scraper.scrapeVenueDate('newyork', '2026-08-03');

            expect(axios.post).toHaveBeenCalledWith(
                scraper.apiUrl,
                expect.stringContaining('action=cc_get_shows'),
                expect.objectContaining({ timeout: 10000 })
            );
            expect(Array.isArray(result)).toBe(true);
            expect(markAlmostSoldOutFromReservation).toHaveBeenCalledWith(result);
        });

        test('throws on request failures and non-JSON bodies when asked to', async () => {
            axios.post.mockResolvedValue({ data: '<html>Just a moment...</html>' });
            await expect(scraper.scrapeVenueDate('newyork', '2026-08-03', { throwOnError: true }))
                .rejects.toThrow('non-JSON');

            axios.post.mockResolvedValue({ data: {} });
            await expect(scraper.scrapeVenueDate('newyork', '2026-08-03', { throwOnError: true }))
                .resolves.toEqual([]);

            axios.post.mockRejectedValue(new Error('timeout'));
            await expect(scraper.scrapeVenueDate('newyork', '2026-08-03', { throwOnError: true }))
                .rejects.toThrow('timeout');
        });

        test('returns an empty list for missing HTML and request failures', async () => {
            axios.post.mockResolvedValue({ data: {} });
            await expect(scraper.scrapeVenueDate('newyork', '2026-08-03')).resolves.toEqual([]);

            axios.post.mockRejectedValue(new Error('timeout'));
            await expect(scraper.scrapeVenueDate('newyork', '2026-08-03')).resolves.toEqual([]);
        });

        test('rethrows a block even when not asked to throw', async () => {
            const blocked = Object.assign(new Error('blocked'), { isCellarBlocked: true });
            cellarHttp.request.mockRejectedValueOnce(blocked);

            await expect(scraper.scrapeVenueDate('newyork', '2026-08-03')).rejects.toBe(blocked);
        });

        test('sends the lineup request through the gateway as JSON', async () => {
            axios.post.mockResolvedValue({ data: {} });
            cellarHttp.request.mockClear();

            await scraper.scrapeVenueDate('newyork', '2026-08-03');

            expect(cellarHttp.request).toHaveBeenCalledWith(expect.any(Function), { expect: 'json' });
        });
    });

    describe('isUpcomingShow', () => {
        const { isUpcomingShow } = ComprehensiveComedyCellarScraper;
        const today = '2026-08-03';
        const yesterday = '2026-08-02';

        test('keeps future dates and drops earlier shows today', () => {
            expect(isUpcomingShow({ date: '2026-08-04', time: '7:00 pm' }, today, '23:00:00')).toBe(true);
            expect(isUpcomingShow({ date: today, time: '7:00 pm' }, today, '18:00:00')).toBe(true);
            expect(isUpcomingShow({ date: today, time: '7:00 pm' }, today, '20:00:00')).toBe(false);
        });

        test("keeps today's late show all day: it starts after midnight tonight", () => {
            const late = { date: today, time: '12:30 am' };
            expect(isUpcomingShow(late, today, '10:00:00')).toBe(true);
            // Previously dropped between 00:30 and 06:00 even though it is ~24h away
            expect(isUpcomingShow(late, today, '00:45:00')).toBe(true);
        });

        test("keeps yesterday's late show only until it starts", () => {
            const late = { date: yesterday, time: '12:30 am' };
            expect(isUpcomingShow(late, today, '00:15:00')).toBe(true);
            expect(isUpcomingShow(late, today, '00:45:00')).toBe(false);
            expect(isUpcomingShow({ date: yesterday, time: '9:00 pm' }, today, '00:15:00')).toBe(false);
        });

        test('rejects shows without a date or a parseable time today', () => {
            expect(isUpcomingShow({ time: '8:00 pm' }, today, '00:00:00')).toBe(false);
            expect(isUpcomingShow({ date: today, time: 'TBA' }, today, '00:00:00')).toBe(false);
        });
    });

    describe('scrapeAllUpcomingShows', () => {
        test('a block stops the scrape, skips the HTML fallback and fails every remaining date', async () => {
            const blocked = Object.assign(new Error('blocked'), { isCellarBlocked: true });
            scraper.fetchShowsFromApi = jest.fn().mockRejectedValue(blocked);
            scraper.scrapeVenueDate = jest.fn(async () => []);

            const result = await scraper.scrapeAllUpcomingShows(2);

            expect(scraper.fetchShowsFromApi).toHaveBeenCalledTimes(1);
            expect(scraper.scrapeVenueDate).not.toHaveBeenCalled();
            expect(result.shows).toEqual([]);
            expect(result.failedDates).toHaveLength(3);
        });

        test('falls back to HTML, removes duplicates, filters past shows, and returns metadata', async () => {
            const immediateTimeout = jest.spyOn(global, 'setTimeout').mockImplementation(callback => {
                callback();
                return 0;
            });
            let firstDate;
            scraper.fetchShowsFromApi = jest.fn(async date => {
                if (!firstDate) firstDate = date;
                return null;
            });
            scraper.scrapeVenueDate = jest.fn(async (_venue, date) => {
                if (date === firstDate) return [];
                return [
                    {
                        date,
                        time: '8:00 pm',
                        location: 'Comedy Cellar',
                        cityCode: 'nyc',
                        comedians: []
                    },
                    {
                        date,
                        time: '8:00 pm',
                        location: 'Comedy Cellar',
                        cityCode: 'nyc',
                        comedians: []
                    }
                ];
            });

            const result = await scraper.scrapeAllUpcomingShows(1);
            immediateTimeout.mockRestore();

            expect(result).toMatchObject({
                source: 'comprehensive_scraper',
                totalShows: 1,
                dateRange: { days: 2 }
            });
            expect(result.shows[0]).toMatchObject({
                dataSource: 'web_scraping',
                location: 'Comedy Cellar'
            });
        });

        test('generates consecutive NY dates across the spring-forward night', async () => {
            jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout', 'setImmediate', 'nextTick', 'queueMicrotask'] });
            // Sat 2026-03-07 23:30 EST; DST starts Sun 2026-03-08. now+24h is 00:30 EDT on the 9th.
            jest.setSystemTime(new Date('2026-03-08T04:30:00Z'));
            const immediateTimeout = jest.spyOn(global, 'setTimeout').mockImplementation(callback => {
                callback();
                return 0;
            });
            const requested = [];
            scraper.fetchShowsFromApi = jest.fn(async date => {
                requested.push(date);
                return [{ date, time: '8:00 pm', location: 'Comedy Cellar', cityCode: 'macdougal' }];
            });

            try {
                const result = await scraper.scrapeAllUpcomingShows(2);
                expect(requested.sort()).toEqual(['2026-03-07', '2026-03-08', '2026-03-09']);
                expect(result.dateRange).toMatchObject({ start: '2026-03-07', end: '2026-03-09' });
            } finally {
                immediateTimeout.mockRestore();
                jest.useRealTimers();
            }
        });

        test('reports dates where every source failed so callers can keep old data', async () => {
            const immediateTimeout = jest.spyOn(global, 'setTimeout').mockImplementation(callback => {
                callback();
                return 0;
            });
            let firstDate;
            scraper.fetchShowsFromApi = jest.fn(async date => {
                if (!firstDate) firstDate = date;
                return null;
            });
            scraper.scrapeVenueDate = jest.fn(async (_venue, date, options) => {
                if (date === firstDate) {
                    expect(options).toEqual({ throwOnError: true });
                    throw new Error('ECONNRESET');
                }
                return [{ date, time: '8:00 pm', location: 'Comedy Cellar', cityCode: 'macdougal' }];
            });

            const result = await scraper.scrapeAllUpcomingShows(1);
            immediateTimeout.mockRestore();

            expect(result.failedDates).toEqual([firstDate]);
            expect(result.shows.every(show => show.date !== firstDate)).toBe(true);
        });

        test('reports a date whose lineup page timed out, but not one that lists no lineups', async () => {
            const immediateTimeout = jest.spyOn(global, 'setTimeout').mockImplementation(callback => {
                callback();
                return 0;
            });
            const dates = [];
            mockGetShowsForDate.mockImplementation(async date => {
                dates.push(date);
                // A late show, so today's is upcoming whatever the time is when the test runs
                return { shows: [{ id: dates.length, date, displayDate: date, time: '12:30 am' }] };
            });
            axios.post
                .mockRejectedValueOnce(new Error('timeout of 10000ms exceeded'))
                .mockResolvedValue({ status: 200, data: { show: { html: '' } } });

            const result = await scraper.scrapeAllUpcomingShows(1);
            immediateTimeout.mockRestore();

            expect(dates).toHaveLength(2);
            expect(result.missingDetailDates).toEqual([dates[0]]);
            expect(result.failedDates).toEqual([]);
            expect(result.shows.map(show => show.date)).toEqual(dates);
        });

        test('tells an API failure from a day the API says has no shows', async () => {
            const dates = [];
            mockGetShowsForDate.mockImplementation(async date => {
                dates.push(date);
                return dates.length === 1 ? null : { shows: [] };
            });
            axios.post.mockResolvedValue({ status: 200, data: { show: { html: '' } } });

            const result = await scraper.scrapeAllUpcomingShows(1);

            expect(dates).toHaveLength(2);
            expect(result.missingApiDates).toEqual([dates[0]]);
            expect(result.failedDates).toEqual([]);
        });

        test('a date where the API and the page both failed is only a failed date', async () => {
            mockGetShowsForDate.mockResolvedValue(null);
            axios.post.mockRejectedValue(new Error('timeout of 10000ms exceeded'));

            const result = await scraper.scrapeAllUpcomingShows(1);

            expect(result.failedDates).toHaveLength(2);
            expect(result.missingApiDates).toEqual([]);
        });

        test('returns null when orchestration fails outside an individual date request', async () => {
            const formatter = Intl.DateTimeFormat;
            const formatSpy = jest.spyOn(Intl, 'DateTimeFormat').mockImplementation(() => {
                throw new Error('formatter unavailable');
            });

            await expect(scraper.scrapeAllUpcomingShows(1)).resolves.toBeNull();
            formatSpy.mockRestore();
            Intl.DateTimeFormat = formatter;
        });
    });
});
