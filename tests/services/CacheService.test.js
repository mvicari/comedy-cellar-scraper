const mockLogger = {
    info: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
    warn: jest.fn()
};

const mockDbService = {
    getCache: jest.fn(),
    setCache: jest.fn(),
    deleteCache: jest.fn(),
    clearExpiredCache: jest.fn()
};

jest.mock('../../utils/logger', () => ({
    child: () => mockLogger
}));

jest.mock('../../services/DatabaseService', () => ({
    getInstance: () => mockDbService
}));

const CacheService = require('../../services/CacheService');

describe('CacheService lifecycle and memory accounting', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockDbService.getCache.mockResolvedValue(null);
        mockDbService.setCache.mockResolvedValue(undefined);
        mockDbService.deleteCache.mockResolvedValue(undefined);
        mockDbService.clearExpiredCache.mockResolvedValue(0);
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    test('starts once, unreferences the maintenance timer, and stops safely', () => {
        const timer = { unref: jest.fn() };
        const setIntervalSpy = jest.spyOn(global, 'setInterval').mockReturnValue(timer);
        const clearIntervalSpy = jest.spyOn(global, 'clearInterval').mockImplementation(() => {});
        const service = new CacheService({ autoStart: false, cleanupIntervalMs: 1000 });

        expect(service.start()).toBe(true);
        expect(service.start()).toBe(false);
        expect(setIntervalSpy).toHaveBeenCalledTimes(1);
        expect(timer.unref).toHaveBeenCalledTimes(1);

        expect(service.stop()).toBe(true);
        expect(service.stop()).toBe(false);
        expect(clearIntervalSpy).toHaveBeenCalledWith(timer);
    });

    test('preserves automatic startup for existing callers', () => {
        const timer = { unref: jest.fn() };
        jest.spyOn(global, 'setInterval').mockReturnValue(timer);
        const service = new CacheService();

        expect(service.cleanupInterval).toBe(timer);
        expect(timer.unref).toHaveBeenCalledTimes(1);
        service.stop();
    });

    test('catches an unexpected rejected cleanup promise from the interval callback', async () => {
        let cleanupCallback;
        const timer = { unref: jest.fn() };
        jest.spyOn(global, 'setInterval').mockImplementation((callback) => {
            cleanupCallback = callback;
            return timer;
        });
        const service = new CacheService({ autoStart: false });
        const error = new Error('cleanup failed');
        service.clearExpired = jest.fn().mockRejectedValue(error);

        service.start();
        cleanupCallback();
        await Promise.resolve();
        await Promise.resolve();

        expect(mockLogger.error).toHaveBeenCalledWith(
            'Unexpected error during periodic cache cleanup:',
            error
        );
        service.stop();
    });

    test('does not inflate memory usage when overwriting a key', async () => {
        const service = new CacheService({ autoStart: false });

        await service.set('lineup', { value: 'first' }, { useDatabase: false });
        await service.set('lineup', { value: 'second' }, { useDatabase: false });

        expect(service.memoryCache.size).toBe(1);
        expect(service.currentCacheSize).toBe(service.estimateSize({ value: 'second' }));
    });

    test('tracks database-backed entries in LRU and size accounting', async () => {
        const data = { shows: [1, 2, 3] };
        mockDbService.getCache.mockResolvedValue({
            data,
            expiresAt: Date.now() + 1000
        });
        const service = new CacheService({ autoStart: false });

        await expect(service.get('lineup')).resolves.toEqual(data);

        expect(service.cacheAccessOrder.has('lineup')).toBe(true);
        expect(service.currentCacheSize).toBe(service.estimateSize(data));
    });
});
