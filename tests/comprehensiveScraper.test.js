const axios = require('axios');
const { markAlmostSoldOutFromReservation } = require('../scraper/reservation');

const mockGetShowsForDate = jest.fn();

jest.mock('axios');
jest.mock('../lib/ComedyCellarAPIClient', () => jest.fn().mockImplementation(() => ({
    getShowsForDate: mockGetShowsForDate
})));
jest.mock('../scraper/reservation', () => ({
    markAlmostSoldOutFromReservation: jest.fn(async () => undefined)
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
        delayMs: 50,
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

        test('returns API data unchanged when HTML is empty or scraping rejects', async () => {
            const apiShows = [{ id: 1 }];
            scraper.scrapeVenueDate = jest.fn().mockResolvedValue([]);
            await expect(scraper.attachHtmlDetails(apiShows, '2026-08-03')).resolves.toBe(apiShows);

            scraper.scrapeVenueDate.mockRejectedValue(new Error('parse failure'));
            await expect(scraper.attachHtmlDetails(apiShows, '2026-08-03')).resolves.toBe(apiShows);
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

        test('returns an empty list for missing HTML and request failures', async () => {
            axios.post.mockResolvedValue({ data: {} });
            await expect(scraper.scrapeVenueDate('newyork', '2026-08-03')).resolves.toEqual([]);

            axios.post.mockRejectedValue(new Error('timeout'));
            await expect(scraper.scrapeVenueDate('newyork', '2026-08-03')).resolves.toEqual([]);
        });
    });

    describe('scrapeAllUpcomingShows', () => {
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
