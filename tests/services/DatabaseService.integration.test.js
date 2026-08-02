const Database = require('better-sqlite3');
const { drizzle } = require('drizzle-orm/better-sqlite3');
const schema = require('../../db/schema');

jest.mock('../../utils/logger', () => ({
    child: () => ({
        info: jest.fn(),
        error: jest.fn(),
        debug: jest.fn(),
        warn: jest.fn()
    })
}));

jest.mock('../../db/config', () => ({ db: {} }));

const DatabaseService = require('../../services/DatabaseService');

const TEST_SCHEMA = `
CREATE TABLE shows (
    id TEXT PRIMARY KEY, date TEXT NOT NULL, display_date TEXT, time TEXT NOT NULL,
    venue TEXT NOT NULL, location TEXT NOT NULL, city TEXT NOT NULL, city_code TEXT NOT NULL,
    show_title TEXT, title TEXT, show_description TEXT, note TEXT,
    is_special_show INTEGER DEFAULT 0, soldout INTEGER DEFAULT 0, almost_sold_out INTEGER DEFAULT 0,
    mint INTEGER DEFAULT 0, cover REAL, cover_price TEXT, available INTEGER, max INTEGER,
    reservation_url TEXT, forward_url TEXT, website TEXT, external_url TEXT, url TEXT,
    room_id INTEGER, timestamp INTEGER, data_source TEXT DEFAULT 'web_scraping',
    last_updated TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT
);
CREATE TABLE comedians (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, bio TEXT, website TEXT,
    social_media TEXT, image_url TEXT, popularity INTEGER DEFAULT 0, total_shows INTEGER DEFAULT 0,
    last_seen TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT
);
CREATE TABLE show_comedians (
    id INTEGER PRIMARY KEY AUTOINCREMENT, show_id TEXT NOT NULL, comedian_id INTEGER NOT NULL,
    "order" INTEGER DEFAULT 0, is_headliner INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(show_id, comedian_id), FOREIGN KEY(show_id) REFERENCES shows(id) ON DELETE CASCADE,
    FOREIGN KEY(comedian_id) REFERENCES comedians(id) ON DELETE CASCADE
);
CREATE TABLE venues (
    id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL UNIQUE, name TEXT NOT NULL, address TEXT,
    city TEXT NOT NULL, state TEXT, country TEXT DEFAULT 'US', phone TEXT, website TEXT,
    capacity INTEGER, description TEXT, amenities TEXT, is_active INTEGER DEFAULT 1,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT
);
CREATE TABLE analytics (
    id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, event TEXT NOT NULL, data TEXT,
    user_agent TEXT, ip_address TEXT, timestamp INTEGER NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE cache (
    id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL UNIQUE, data BLOB NOT NULL,
    expires_at INTEGER NOT NULL, source TEXT NOT NULL, metadata TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT
);
CREATE TABLE settings (
    id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL UNIQUE, value TEXT NOT NULL,
    type TEXT NOT NULL, description TEXT, is_public INTEGER DEFAULT 0,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT
);
`;

function show(overrides = {}) {
    return {
        date: '2026-08-02',
        displayDate: '2026-08-02',
        time: '8:00 PM',
        venue: 'MacDougal',
        location: 'Comedy Cellar',
        city: 'New York',
        cityCode: 'nyc',
        ...overrides
    };
}

describe('DatabaseService with SQLite', () => {
    let sqlite;
    let service;

    beforeEach(() => {
        sqlite = new Database(':memory:');
        sqlite.pragma('foreign_keys = ON');
        sqlite.exec(TEST_SCHEMA);
        service = new DatabaseService(drizzle(sqlite, { schema }));
    });

    afterEach(() => {
        sqlite.close();
        jest.restoreAllMocks();
    });

    test('upserts shows, generates stable IDs, filters, paginates, and invalidates cached reads', async () => {
        const saved = await service.saveShows([
            show(),
            show({ date: '2026-08-03', displayDate: '2026-08-03', time: '9:00 PM', venue: 'Village' }),
            show({ date: '2026-08-04', displayDate: '2026-08-04', time: '10:00 PM', city: 'Boston' })
        ]);
        expect(saved).toHaveLength(3);
        expect(saved[0].id).toBe('2026-08-02-800pm-macdougal');

        expect(await service.getShows({ city: 'New York', fromDate: '2026-08-02', toDate: '2026-08-03' }))
            .toHaveLength(2);
        expect((await service.getShows({ venue: 'Village' }))[0].date).toBe('2026-08-03');
        expect(await service.getShows({ limit: 1, offset: 1, useCache: false }))
            .toEqual([expect.objectContaining({ date: '2026-08-03' })]);

        const cached = await service.getShows({ date: '2026-08-02' });
        sqlite.prepare("UPDATE shows SET title = 'changed outside service' WHERE id = ?").run(saved[0].id);
        expect(await service.getShows({ date: '2026-08-02' })).toBe(cached);

        await service.saveShows([show({ id: saved[0].id, title: 'Updated through service' })]);
        expect((await service.getShows({ date: '2026-08-02' }))[0].title).toBe('Updated through service');
        expect(await service.getShowById(saved[0].id)).toMatchObject({ id: saved[0].id });
        expect(await service.getShowById('missing')).toBeNull();
    });

    test('stores comedians and treats LIKE metacharacters as literal search text', async () => {
        const percent = await service.saveComedian({ name: 'A% Comic', popularity: 2 });
        await service.saveComedian({ name: 'Another Comic', popularity: 20 });
        const underscore = await service.saveComedian({ name: 'B_ Comic', popularity: 1 });

        expect(await service.getComedians()).toEqual([
            expect.objectContaining({ name: 'Another Comic' }),
            expect.objectContaining({ name: 'A% Comic' }),
            expect.objectContaining({ name: 'B_ Comic' })
        ]);
        expect(await service.getComedians('%')).toEqual([expect.objectContaining({ id: percent.id })]);
        expect(await service.getComedians('_')).toEqual([expect.objectContaining({ id: underscore.id })]);
    });

    test('links comedians once and returns ordered lineup details', async () => {
        const [savedShow] = await service.saveShows([show()]);
        const first = await service.saveComedian({ name: 'First Comic' });
        const second = await service.saveComedian({ name: 'Headliner' });
        expect(await service.linkShowComedian(savedShow.id, second.id, 2, true)).toMatchObject({ isHeadliner: true });
        await service.linkShowComedian(savedShow.id, first.id, 1, false);
        expect(await service.linkShowComedian(savedShow.id, first.id, 1, false)).toBeUndefined();

        const result = await service.getShowWithComedians(savedShow.id);
        expect(result.comedians.map(comedian => comedian.name)).toEqual(['First Comic', 'Headliner']);
        expect(result.comedians[1]).toMatchObject({ order: 2, isHeadliner: true });
        expect(await service.getShowWithComedians('missing')).toBeNull();
    });

    test('upserts venues and returns only active venues alphabetically', async () => {
        await service.saveVenue({ key: 'z', name: 'Zulu', city: 'New York', isActive: false });
        await service.saveVenue({ key: 'a', name: 'Alpha', city: 'New York', isActive: true });
        const updated = await service.saveVenue({ key: 'a', name: 'Alpha Updated', city: 'Boston', isActive: true });
        expect(updated.city).toBe('Boston');
        expect(await service.getVenues()).toEqual([expect.objectContaining({ name: 'Alpha Updated' })]);
    });

    test('stores and filters analytics in descending timestamp order', async () => {
        await service.saveAnalytics({ sessionId: 's1', event: 'view', timestamp: 100 });
        await service.saveAnalytics({ sessionId: 's1', event: 'click', timestamp: 200 });
        await service.saveAnalytics({ sessionId: 's2', event: 'click', timestamp: 300 });

        expect(await service.getAnalytics({
            sessionId: 's1',
            event: 'click',
            fromTime: 150,
            toTime: 250,
            limit: 1
        })).toEqual([expect.objectContaining({ timestamp: 200 })]);
        expect((await service.getAnalytics()).map(entry => entry.timestamp)).toEqual([300, 200, 100]);
    });

    test('round-trips compressed cache data, supports legacy JSON, and removes expired entries', async () => {
        const expires = Date.now() + 60000;
        await service.setCache('fresh', { shows: [1, 2] }, expires, 'api', { version: 1 });
        expect(await service.getCache('fresh')).toMatchObject({
            key: 'fresh',
            data: { shows: [1, 2] },
            metadata: { version: 1 }
        });
        expect(await service.getCache('missing')).toBeNull();

        sqlite.prepare('INSERT INTO cache (key, data, expires_at, source) VALUES (?, ?, ?, ?)')
            .run('legacy', Buffer.from(JSON.stringify({ old: true })), expires, 'legacy');
        expect(await service.getCache('legacy')).toMatchObject({ data: { old: true } });

        await service.setCache('expired', { stale: true }, Date.now() - 1);
        expect(await service.getCache('expired')).toBeNull();
        expect(sqlite.prepare("SELECT count(*) count FROM cache WHERE key = 'expired'").get().count).toBe(0);

        sqlite.prepare('INSERT INTO cache (key, data, expires_at, source) VALUES (?, ?, ?, ?)')
            .run('expired-2', Buffer.from('{}'), Date.now() - 1, 'test');
        expect(await service.clearExpiredCache()).toBe(1);
        await service.deleteCache('fresh');
        expect(await service.getCache('fresh')).toBeNull();
    });

    test('serializes typed settings and returns aggregate table statistics', async () => {
        await service.setSetting('string', 'value');
        await service.setSetting('number', 42, 'number');
        await service.setSetting('boolean', true, 'boolean');
        await service.setSetting('json', { enabled: true }, 'json', 'flags', true);

        expect((await service.getSetting('string')).value).toBe('value');
        expect((await service.getSetting('number')).value).toBe(42);
        expect((await service.getSetting('boolean')).value).toBe(true);
        expect((await service.getSetting('json')).value).toEqual({ enabled: true });
        expect(await service.getSetting('missing')).toBeNull();

        await service.saveShows([show()]);
        await service.saveComedian({ name: 'Comic' });
        await service.saveVenue({ key: 'm', name: 'MacDougal', city: 'New York' });
        await service.saveAnalytics({ sessionId: 's', event: 'view', timestamp: 1 });
        expect(await service.getStats()).toEqual({ shows: 1, comedians: 1, venues: 1, analytics: 1 });
    });

    test('expires query-cache entries and evicts the oldest entry at its size bound', () => {
        jest.spyOn(Date, 'now').mockReturnValue(1000);
        service.queryCacheTTL = 10;
        service.maxQueryCacheSize = 2;
        service._cacheQueryResult('first', [1]);
        service._cacheQueryResult('second', [2]);
        service._cacheQueryResult('third', [3]);
        expect(service._getCachedQuery('first')).toBeNull();
        expect(service.getQueryCacheStats().entries).toEqual(['second', 'third']);

        Date.now.mockReturnValue(1011);
        expect(service._getCachedQuery('second')).toBeNull();
    });
});
