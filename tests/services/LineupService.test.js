const LineupService = require('../../services/LineupService');

// Mock dependencies
jest.mock('fs', () => ({
    promises: {
        readFile: jest.fn().mockRejectedValue({ code: 'ENOENT' }), // Default: file not found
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
    scraping: { daysAhead: 90 }
}));

const ComprehensiveComedyCellarScraper = require('../../comprehensive-scraper');

describe('LineupService', () => {
    let service;
    let mockScraperInstance;

    beforeEach(() => {
        jest.clearAllMocks();

        // Setup Scraper mock
        mockScraperInstance = {
            scrapeAllUpcomingShows: jest.fn().mockResolvedValue({
                shows: [{ id: '1', title: 'Test Show' }],
                venues: {}
            })
        };
        ComprehensiveComedyCellarScraper.mockImplementation(() => mockScraperInstance);

        service = new LineupService({});
    });

    test('refreshLineup should prevent concurrent scrapes', async () => {
        // Slow down the scraper to simulate work
        mockScraperInstance.scrapeAllUpcomingShows.mockImplementation(() =>
            new Promise(resolve => setTimeout(() => resolve({ shows: [] }), 50))
        );

        // Call refreshLineup twice concurrently
        const promise1 = service.refreshLineup();
        const promise2 = service.refreshLineup();

        await Promise.all([promise1, promise2]);

        expect(mockScraperInstance.scrapeAllUpcomingShows).toHaveBeenCalledTimes(1);
    });

    test('refreshLineup should save state to file on success', async () => {
        const fs = require('fs');
        await service.refreshLineup();

        expect(fs.promises.writeFile).toHaveBeenCalled();
        // Check if the first argument to writeFile contains the correct path part
        expect(fs.promises.writeFile.mock.calls[0][0]).toContain('lineup-cache.json');
    });

    test('writes state files atomically via temp file + rename', async () => {
        const fs = require('fs');
        await service.refreshLineup();

        const [tmpPath] = fs.promises.writeFile.mock.calls[0];
        expect(tmpPath).toMatch(/lineup-cache\.json\.\d+\.tmp$/);
        expect(fs.promises.rename).toHaveBeenCalledWith(tmpPath, expect.stringMatching(/lineup-cache\.json$/));
        expect(fs.promises.rename).toHaveBeenCalledWith(
            expect.stringMatching(/lineup\.json\.\d+\.tmp$/),
            expect.stringMatching(/public[\\/]lineup\.json$/)
        );
    });

    test('keeps previous shows for dates the scraper reported as failed', async () => {
        service.state.data = {
            shows: [
                { date: '2099-01-01', time: '8:00 pm', location: 'A', comedians: [{ name: 'Old A' }] },
                { date: '2099-01-02', time: '8:00 pm', location: 'A', comedians: [{ name: 'Kept B' }] }
            ]
        };
        mockScraperInstance.scrapeAllUpcomingShows.mockResolvedValue({
            shows: [{ date: '2099-01-01', time: '9:00 pm', location: 'A', comedians: [{ name: 'New A' }] }],
            failedDates: ['2099-01-02'],
            venues: {}
        });

        const result = await service.refreshLineup();

        expect(result.shows.map(s => s.comedians[0].name)).toEqual(['New A', 'Kept B']);
        expect(result.totalShows).toBe(2);
        expect(service.state.data.shows).toHaveLength(2);
    });

    test('keeps lineups, but not stale availability, when only the lineup page failed', async () => {
        const date = '2099-01-02';
        const lineup = [{ name: 'Kept', bio: 'Bio', website: 'https://kept.example' }];
        service.state.data = {
            shows: [
                { id: 1, date, time: '7:00 pm', location: 'A', available: 50, comedians: lineup },
                { id: 2, date, time: '8:00 pm', location: 'A', comedians: [{ name: 'Cancelled' }] },
                { date, time: '10:00 pm', location: 'A', comedians: [{ name: 'Page only' }] },
                { id: 4, date: '2099-01-03', time: '8:00 pm', location: 'A', comedians: [{ name: 'Dropped' }] }
            ]
        };
        mockScraperInstance.scrapeAllUpcomingShows.mockResolvedValue({
            shows: [
                { id: 1, date, time: '7:00 pm', location: 'A', available: 3, comedians: [] },
                { id: 3, date, time: '9:00 pm', location: 'A', comedians: [] },
                // This date's page loaded and no longer lists anyone, so its lineup must clear
                { id: 4, date: '2099-01-03', time: '8:00 pm', location: 'A', comedians: [] }
            ],
            failedDates: [],
            missingDetailDates: [date],
            venues: {}
        });

        const result = await service.refreshLineup();

        expect(result.shows.map(s => [s.time, s.comedians.map(c => c.name)])).toEqual([
            ['7:00 pm', ['Kept']],
            ['9:00 pm', []],
            ['10:00 pm', ['Page only']],
            ['8:00 pm', []]
        ]);
        expect(result.shows[0]).toMatchObject({ available: 3, comedians: lineup });
        expect(result.totalShows).toBe(4);
    });

    test('does not duplicate a show first seen on the page once the API lists it', async () => {
        const date = '2099-01-02';
        const show = { date, time: '7:00 pm', venue: 'macdougal', timestamp: 4070995200 };
        service.state.data = { shows: [{ ...show, comedians: [{ name: 'Kept' }] }] };
        mockScraperInstance.scrapeAllUpcomingShows.mockResolvedValue({
            shows: [{ ...show, id: 1, available: 3, comedians: [] }],
            failedDates: [],
            missingDetailDates: [date],
            venues: {}
        });

        const result = await service.refreshLineup();

        expect(result.shows).toHaveLength(1);
        expect(result.shows[0]).toMatchObject({ id: 1, available: 3, comedians: [{ name: 'Kept' }] });
    });

    test('keeps known shows, with the lineups the page lists now, when only the API failed', async () => {
        const [date, tbaDate, newDate] = ['2099-01-02', '2099-01-03', '2099-01-04'];
        const venue = 'macdougal';
        service.state.data = {
            shows: [
                { id: 1, date, time: '7:00 pm', venue, available: 50, comedians: [{ name: 'Replaced' }] },
                { id: 2, date, time: '9:00 pm', venue, comedians: [] },
                { date, time: '10:00 pm', venue, comedians: [{ name: 'Page only, gone' }] },
                { id: 3, date: tbaDate, time: '8:00 pm', venue, comedians: [] }
            ]
        };
        mockScraperInstance.scrapeAllUpcomingShows.mockResolvedValue({
            shows: [
                { date, time: '7:00 pm', venue, comedians: [{ name: 'Current' }] },
                { date: newDate, time: '8:00 pm', venue, comedians: [{ name: 'New' }] }
            ],
            failedDates: [],
            missingApiDates: [date, tbaDate, newDate],
            venues: {}
        });

        const result = await service.refreshLineup();

        expect(result.shows.map(s => [s.id, s.date, s.comedians.map(c => c.name)])).toEqual([
            [1, date, ['Current']],
            [2, date, []],
            [3, tbaDate, []],
            [undefined, newDate, ['New']]
        ]);
        expect(result.shows[0].available).toBe(50);
        expect(result.totalShows).toBe(4);
    });

    test('notifies push with the previous snapshot, including carried-over dates', async () => {
        const pushService = { notifyLineupChanges: jest.fn().mockResolvedValue() };
        service = new LineupService({}, pushService);
        const previous = [{ date: '2099-01-02', time: '8:00 pm', location: 'A', comedians: [{ name: 'B' }] }];
        service.state.data = { shows: previous };
        mockScraperInstance.scrapeAllUpcomingShows.mockResolvedValue({
            shows: [{ date: '2099-01-01', time: '8:00 pm', location: 'A', comedians: [] }],
            failedDates: ['2099-01-02']
        });

        await service.refreshLineup();

        const [prev, next] = pushService.notifyLineupChanges.mock.calls[0];
        expect(prev).toBe(previous);
        // The failed date's show is still present, so its comedians are not "newly added" later
        expect(next.some(s => s.date === '2099-01-02')).toBe(true);
    });

    test('getLineup does not start an extra scrape just because the cache TTL passed', async () => {
        await service.stateLoaded;
        service.state.data = { shows: [{ date: '2099-01-01', time: '8:00 pm', comedians: [{ name: 'A' }] }] };
        service.state.lastUpdated = new Date(Date.now() - 10 * 60 * 1000).toISOString(); // 10 min > 300s TTL

        await service.getLineup();
        expect(mockScraperInstance.scrapeAllUpcomingShows).not.toHaveBeenCalled();

        // Far beyond any cron cadence: the safety-net refresh fires
        service.state.lastUpdated = new Date(Date.now() - 31 * 60 * 1000).toISOString();
        await service.getLineup();
        // The background refresh is queued behind the refresh chain, so let it start
        await new Promise(resolve => setImmediate(resolve));
        expect(mockScraperInstance.scrapeAllUpcomingShows).toHaveBeenCalledTimes(1);
    });

    test('getLineup does not re-scrape on every request while scrapes keep failing', async () => {
        await service.stateLoaded;
        mockScraperInstance.scrapeAllUpcomingShows.mockResolvedValue(null);

        await expect(service.getLineup()).resolves.toBeNull();
        await expect(service.getLineup()).resolves.toBeNull();
        await expect(service.getLineup()).resolves.toBeNull();

        expect(mockScraperInstance.scrapeAllUpcomingShows).toHaveBeenCalledTimes(1);
    });

    test('loading the disk snapshot tolerates missing pricingData and never clobbers fresher state', async () => {
        const fs = require('fs');
        fs.promises.readFile.mockResolvedValueOnce(JSON.stringify({
            data: { shows: [{ id: 'disk' }] },
            lastUpdated: '2020-01-01T00:00:00.000Z'
        }));
        const loaded = new LineupService({});
        await loaded.stateLoaded;
        expect(loaded.state.data.shows[0].id).toBe('disk');
        expect(loaded.getStats().pricingStats.totalTrackedPrices).toBe(0);

        fs.promises.readFile.mockResolvedValueOnce(JSON.stringify({ data: { shows: [{ id: 'disk' }] } }));
        const fresh = new LineupService({});
        fresh.state.data = { shows: [{ id: 'memory' }] };
        await fresh.stateLoaded;
        expect(fresh.state.data.shows[0].id).toBe('memory');
    });
});
