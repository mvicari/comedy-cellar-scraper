/**
 * Refresh tier configuration tests.
 *
 * Caught during a live server boot: with SCRAPE_DAYS_AHEAD=1 the far tier was built as
 * `{ startOffset: 15, daysAhead: 1 }` — an inverted window that scrapes nothing and
 * logs "far refresh scheduled for days 15-1". Tiers are now clamped to the horizon.
 */
describe('config.scraping.tiers', () => {
    const ORIGINAL_ENV = process.env;

    const loadConfig = (daysAhead) => {
        jest.resetModules();
        process.env = { ...ORIGINAL_ENV };
        if (daysAhead === undefined) {
            delete process.env.SCRAPE_DAYS_AHEAD;
        } else {
            process.env.SCRAPE_DAYS_AHEAD = String(daysAhead);
        }
        return require('../config/default');
    };

    afterEach(() => {
        process.env = ORIGINAL_ENV;
        jest.resetModules();
    });

    test('the default horizon yields three contiguous, non-overlapping tiers', () => {
        const { tiers, daysAhead } = loadConfig(undefined).scraping;

        expect(daysAhead).toBe(30);
        expect(tiers.near).toEqual({ startOffset: 0, daysAhead: 3 });
        expect(tiers.mid).toEqual({ startOffset: 4, daysAhead: 14 });
        expect(tiers.far).toEqual({ startOffset: 15, daysAhead: 30 });

        // No gaps and no overlaps across the horizon.
        expect(tiers.mid.startOffset).toBe(tiers.near.daysAhead + 1);
        expect(tiers.far.startOffset).toBe(tiers.mid.daysAhead + 1);
        expect(tiers.far.daysAhead).toBe(daysAhead);
    });

    test('every tier is a valid (non-inverted) window at any horizon', () => {
        [1, 2, 5, 14, 15, 30, 90, 365].forEach(horizon => {
            const { tiers } = loadConfig(horizon).scraping;
            Object.entries(tiers).forEach(([name, window]) => {
                expect(`${name}:${window.startOffset <= window.daysAhead}`).toBe(`${name}:true`);
            });
        });
    });

    test('a short horizon drops tiers that fall entirely beyond it', () => {
        const { tiers } = loadConfig(1).scraping;

        expect(tiers.near).toEqual({ startOffset: 0, daysAhead: 1 });
        expect(tiers.mid).toBeUndefined();
        expect(tiers.far).toBeUndefined();
    });

    test('a mid-length horizon clamps the last surviving tier to it', () => {
        const { tiers } = loadConfig(10).scraping;

        expect(tiers.near).toEqual({ startOffset: 0, daysAhead: 3 });
        expect(tiers.mid).toEqual({ startOffset: 4, daysAhead: 10 });
        expect(tiers.far).toBeUndefined();
    });

    test('an extended horizon pushes only the far tier outward', () => {
        const { tiers } = loadConfig(365).scraping;

        expect(tiers.near).toEqual({ startOffset: 0, daysAhead: 3 });
        expect(tiers.mid).toEqual({ startOffset: 4, daysAhead: 14 });
        expect(tiers.far).toEqual({ startOffset: 15, daysAhead: 365 });
    });
});
