const fs = require('fs').promises;
const os = require('os');
const path = require('path');

jest.mock('../../utils/logger', () => ({
    child: () => ({
        info: jest.fn(),
        error: jest.fn(),
        debug: jest.fn(),
        warn: jest.fn()
    })
}));

jest.mock('../../config/default', () => ({ analytics: { maxEntries: 3 } }));

const AnalyticsStore = require('../../lib/AnalyticsStore');

function createStore(analyticsDir) {
    const store = Object.create(AnalyticsStore.prototype);
    Object.assign(store, {
        analyticsDir,
        maxFileSize: 10 * 1024 * 1024,
        maxFiles: 10,
        currentFile: null,
        memoryBuffer: [],
        maxMemoryBufferSize: 3,
        flushInterval: 5000,
        flushTimer: null
    });
    return store;
}

describe('AnalyticsStore', () => {
    let analyticsDir;
    let store;

    beforeEach(async () => {
        analyticsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'analytics-store-test-'));
        store = createStore(analyticsDir);
    });

    afterEach(async () => {
        if (store.flushTimer) clearInterval(store.flushTimer);
        jest.useRealTimers();
        jest.restoreAllMocks();
        await fs.rm(analyticsDir, { recursive: true, force: true });
    });

    test('creates a current file when none exists and reuses the latest eligible file', async () => {
        await store.loadCurrentFile();
        expect(path.basename(store.currentFile)).toMatch(/^analytics-.*\.json$/);
        expect(JSON.parse(await fs.readFile(store.currentFile, 'utf8'))).toEqual([]);

        const newer = path.join(analyticsDir, 'analytics-z-latest.json');
        await fs.writeFile(newer, '[]');
        await store.loadCurrentFile();
        expect(store.currentFile).toBe(newer);
    });

    test('rotates oversized files and keeps only the configured number of archives', async () => {
        store.maxFileSize = 1;
        store.maxFiles = 2;
        for (const name of ['analytics-1.json', 'analytics-2.json', 'analytics-3.json']) {
            await fs.writeFile(path.join(analyticsDir, name), '[{}]');
        }

        await store.loadCurrentFile();
        const files = (await fs.readdir(analyticsDir)).filter(name => name.startsWith('analytics-')).sort();
        expect(files).toHaveLength(2);
        expect(files).not.toContain('analytics-1.json');
        expect(store.currentFile).toContain('analytics-');
    });

    test('buffers entries within its memory bound and flushes valid JSON to disk', async () => {
        await store.createNewFile();
        jest.spyOn(Date, 'now')
            .mockReturnValueOnce(100)
            .mockReturnValueOnce(200)
            .mockReturnValueOnce(300)
            .mockReturnValueOnce(400);

        await store.store('discarded', [{ event: 'old' }]);
        await store.store('s1', [{ event: 'view' }]);
        await store.store('s1', [{ event: 'click' }]);
        const result = await store.store('s2', [{ event: 'view' }]);
        expect(result).toEqual({ success: true, buffered: 3 });
        expect(store.memoryBuffer.map(entry => entry.sessionId)).toEqual(['s1', 's1', 's2']);

        await store.flush();
        expect(store.memoryBuffer).toEqual([]);
        const saved = JSON.parse(await fs.readFile(store.currentFile, 'utf8'));
        expect(saved.map(entry => entry.timestamp)).toEqual([200, 300, 400]);

        await expect(store.flush()).resolves.toBeUndefined();
    });

    test('entries stored during a flush are kept, and overlapping flushes do not duplicate', async () => {
        await store.createNewFile();
        store.memoryBuffer = [{ sessionId: 'a', events: [], timestamp: 1 }];

        const first = store.flush();
        const overlapping = store.flush();
        store.memoryBuffer.push({ sessionId: 'late', events: [], timestamp: 2 });
        await Promise.all([first, overlapping]);

        expect(store.memoryBuffer.map(entry => entry.sessionId)).toEqual(['late']);
        await store.flush();
        const saved = JSON.parse(await fs.readFile(store.currentFile, 'utf8'));
        expect(saved.map(entry => entry.sessionId)).toEqual(['a', 'late']);
    });

    test('a failed flush returns the entries to the buffer', async () => {
        store.currentFile = path.join(analyticsDir, 'missing-dir', 'file.json');
        store.memoryBuffer = [{ sessionId: 'keep', events: [], timestamp: 1 }];
        await store.flush();
        expect(store.memoryBuffer.map(entry => entry.sessionId)).toEqual(['keep']);
    });

    test('recovers from a corrupted current file while flushing buffered data', async () => {
        store.currentFile = path.join(analyticsDir, 'analytics-corrupted.json');
        await fs.writeFile(store.currentFile, '{not json');
        store.memoryBuffer = [{ sessionId: 'recovered', events: [], timestamp: 1 }];

        await store.flush();

        expect(JSON.parse(await fs.readFile(store.currentFile, 'utf8'))).toEqual([
            { sessionId: 'recovered', events: [], timestamp: 1 }
        ]);
    });

    test('queries disk and memory together with event, session, and time filters', async () => {
        await fs.writeFile(path.join(analyticsDir, 'analytics-1.json'), JSON.stringify([
            { sessionId: 's1', events: [{ event: 'view' }], timestamp: 100 },
            { sessionId: 's1', events: [{ event: 'click' }], timestamp: 200 },
            { sessionId: 's2', events: [{ event: 'view' }], timestamp: 300 }
        ]));
        await fs.writeFile(path.join(analyticsDir, 'analytics-bad.json'), '{bad');
        store.memoryBuffer = [
            { sessionId: 's1', events: [{ event: 'view' }], timestamp: 400 },
            { sessionId: 's2', events: [{ event: 'view' }], timestamp: 500 }
        ];

        const results = await store.query({
            event: 'view',
            sessionId: 's1',
            startTime: 50,
            endTime: 450,
            limit: 10
        });
        expect(results.map(entry => entry.timestamp)).toEqual([400, 100]);
        expect((await store.query({ limit: 2 })).map(entry => entry.timestamp)).toEqual([500, 400]);
    });

    test('reports file and buffer statistics', async () => {
        store.currentFile = path.join(analyticsDir, 'analytics-current.json');
        await fs.writeFile(store.currentFile, 'x'.repeat(1000));
        store.memoryBuffer = [{ timestamp: 1 }];

        expect(await store.getStats()).toEqual({
            totalFiles: 1,
            totalSize: 1000,
            totalEntries: 3,
            memoryBufferSize: 1,
            currentFile: 'analytics-current.json'
        });
    });

    test('periodic flushing is idempotent, unreferenced, and stopped by cleanup', async () => {
        jest.useFakeTimers();
        await store.createNewFile();
        const flush = jest.spyOn(store, 'flush').mockResolvedValue(undefined);

        store.startPeriodicFlush();
        const timer = store.flushTimer;
        store.startPeriodicFlush();
        expect(store.flushTimer).toBe(timer);
        expect(timer.hasRef()).toBe(false);

        jest.advanceTimersByTime(store.flushInterval);
        expect(flush).toHaveBeenCalledTimes(1);
        await store.cleanup();
        expect(store.flushTimer).toBeNull();
    });
});
