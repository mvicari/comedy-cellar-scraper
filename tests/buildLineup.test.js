/**
 * build-lineup.js feeds the GitHub Pages deploy, so a blocked run must fail loudly and
 * write nothing rather than publish a truncated (or empty) lineup.
 */
const mockGetShowsForDate = jest.fn();
const mockScrape = jest.fn();
const mockGetCooldown = jest.fn();

jest.mock('fs');
jest.mock('../lib/ComedyCellarAPIClient', () => jest.fn().mockImplementation(() => ({
    getShowsForDate: mockGetShowsForDate
})));
jest.mock('../comprehensive-scraper', () => jest.fn().mockImplementation(() => ({
    scrapeAllUpcomingShows: mockScrape
})));
jest.mock('../lib/cellarHttp', () => ({
    getCooldown: (...args) => mockGetCooldown(...args),
    isBlockedError: error => Boolean(error && error.isCellarBlocked)
}));

const fs = require('fs');
const { buildLineup } = require('../scripts/build-lineup');

const show = { id: 1, date: '2026-10-05', time: '8:00 pm', reservationUrl: 'https://www.comedycellar.com/reservations-newyork/?showid=1' };
const blockedError = () => Object.assign(new Error('paused'), { isCellarBlocked: true });

describe('build-lineup', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        jest.spyOn(console, 'log').mockImplementation(() => {});
        jest.spyOn(console, 'warn').mockImplementation(() => {});
        mockGetCooldown.mockReturnValue({ active: false });
        mockScrape.mockResolvedValue({ shows: [{ ...show }], totalShows: 1, failedDates: [] });
        mockGetShowsForDate.mockResolvedValue({ shows: [] });
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    test('a scrape that was blocked rejects and writes nothing', async () => {
        mockScrape.mockResolvedValue({ shows: [], totalShows: 0, failedDates: ['2026-10-04', '2026-10-05'] });
        mockGetCooldown.mockReturnValue({ active: true, until: '2026-10-04T13:00:00.000Z' });

        await expect(buildLineup()).rejects.toThrow(/blocked.*nothing was written/i);
        expect(fs.writeFileSync).not.toHaveBeenCalled();
    });

    test('a block during enrichment rejects and writes nothing', async () => {
        mockGetShowsForDate.mockRejectedValue(blockedError());
        mockGetCooldown.mockReturnValueOnce({ active: false }).mockReturnValue({ active: true });

        await expect(buildLineup()).rejects.toMatchObject({ isCellarBlocked: true });
        expect(mockGetShowsForDate).toHaveBeenCalledTimes(1);
        expect(fs.writeFileSync).not.toHaveBeenCalled();
    });

    test('a cooldown that opens during the enrichment pass is caught before writing', async () => {
        mockGetCooldown.mockReturnValueOnce({ active: false }).mockReturnValue({ active: true });

        await expect(buildLineup()).rejects.toThrow(/blocked.*nothing was written/i);
        expect(fs.writeFileSync).not.toHaveBeenCalled();
    });

    test('a clean run writes lineup.json and the gzip copy', async () => {
        await buildLineup();

        const written = fs.writeFileSync.mock.calls.map(([file]) => file);
        expect(written).toEqual([
            expect.stringMatching(/public[\\/]lineup\.json$/),
            expect.stringMatching(/public[\\/]lineup\.json\.gz$/)
        ]);
        expect(JSON.parse(fs.writeFileSync.mock.calls[0][1])).toMatchObject({ totalShows: 1, shows: [{ id: 1 }] });
    });
});
