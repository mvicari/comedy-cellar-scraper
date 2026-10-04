const { isFreshLineup, isUsableLineup, MAX_AGE_MS } = require('../scripts/fetch-droplet-lineup');

describe('isFreshLineup', () => {
    const now = Date.parse('2026-10-04T12:00:00.000Z');
    const shows = [{ date: '2026-10-05', time: '8:00 pm' }];
    const at = (ageMs) => new Date(now - ageMs).toISOString();

    test('accepts a non-empty lineup updated within the limit', () => {
        expect(isFreshLineup({ shows, lastUpdated: at(60 * 1000) }, now)).toBe(true);
        expect(isFreshLineup({ shows, lastUpdated: at(MAX_AGE_MS - 1) }, now)).toBe(true);
    });

    test('rejects a stale lineup', () => {
        expect(isFreshLineup({ shows, lastUpdated: at(MAX_AGE_MS) }, now)).toBe(false);
    });

    test.each([
        ['null', null],
        ['an error page parsed as a string', '<html></html>'],
        ['no shows key', { lastUpdated: at(0) }],
        ['an empty show list', { shows: [], lastUpdated: at(0) }],
        ['no timestamp', { shows }],
        ['an unparseable timestamp', { shows, lastUpdated: 'yesterday' }]
    ])('rejects %s', (_name, data) => {
        expect(isFreshLineup(data, now)).toBe(false);
    });
});

describe('isUsableLineup', () => {
    const now = Date.parse('2026-10-04T12:00:00.000Z');
    const shows = [{ date: '2026-10-05', time: '8:00 pm' }];
    const stale = { shows, lastUpdated: new Date(now - 2 * MAX_AGE_MS).toISOString() };
    const fresh = { shows, lastUpdated: new Date(now - 60 * 1000).toISOString() };

    test('a stale lineup is accepted while the droplet is in a cooldown', () => {
        expect(isUsableLineup(stale, { cooldownActive: true, now })).toBe(true);
    });

    test('a stale lineup is rejected when there is no cooldown', () => {
        expect(isUsableLineup(stale, { cooldownActive: false, now })).toBe(false);
    });

    test('a fresh lineup is accepted when there is no cooldown', () => {
        expect(isUsableLineup(fresh, { cooldownActive: false, now })).toBe(true);
    });

    test.each([
        ['an empty show list', { shows: [], lastUpdated: fresh.lastUpdated }],
        ['no shows key', { lastUpdated: fresh.lastUpdated }],
        ['a string', '<html></html>'],
        ['null', null]
    ])('%s is rejected even during a cooldown', (_name, data) => {
        expect(isUsableLineup(data, { cooldownActive: true, now })).toBe(false);
    });
});
