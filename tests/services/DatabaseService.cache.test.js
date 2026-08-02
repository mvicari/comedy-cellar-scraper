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

describe('DatabaseService query cache invalidation', () => {
    test('clears unfiltered, city-filtered, and date-filtered show results', () => {
        const service = new DatabaseService({});
        const keys = [
            service._generateQueryCacheKey({ method: 'getShows', filters: {} }),
            service._generateQueryCacheKey({ method: 'getShows', filters: { city: 'New York' } }),
            service._generateQueryCacheKey({ method: 'getShows', filters: { date: '2026-08-02' } })
        ];

        keys.forEach((key) => service._cacheQueryResult(key, []));
        expect(service.getQueryCacheStats().size).toBe(3);

        service.invalidateShowsCache();

        expect(service.getQueryCacheStats().size).toBe(0);
    });
});
