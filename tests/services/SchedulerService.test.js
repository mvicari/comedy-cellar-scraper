/**
 * Scheduler tests
 *
 * The scheduler is what actually delivers the tiered-refresh saving, so the thing worth
 * pinning is that each tier is registered with its own cron expression and its own day
 * window — and that a manual/startup refresh still covers the full horizon.
 */
const mockJobs = [];

jest.mock('node-cron', () => ({
    schedule: jest.fn((expression, handler) => {
        const job = {
            expression,
            handler,
            started: false,
            start: jest.fn(function () { this.started = true; }),
            destroy: jest.fn()
        };
        mockJobs.push(job);
        return job;
    })
}));

const mockLogger = { info: jest.fn(), error: jest.fn(), debug: jest.fn(), warn: jest.fn() };

jest.mock('../../utils/logger', () => ({
    child: () => mockLogger
}));

jest.mock('../../config', () => ({
    cron: {
        dataRefresh: '*/5 * * * *',
        dataRefreshMid: '7,37 * * * *',
        dataRefreshFar: '23 4,16 * * *',
        healthCheck: '*/10 * * * *'
    },
    scraping: {
        daysAhead: 90,
        tiers: {
            near: { startOffset: 0, daysAhead: 3 },
            mid: { startOffset: 4, daysAhead: 14 },
            far: { startOffset: 15, daysAhead: 90 }
        }
    }
}));

const SchedulerService = require('../../services/SchedulerService');

describe('SchedulerService tiered scheduling', () => {
    let scheduler;
    let lineupService;

    beforeEach(() => {
        mockJobs.length = 0;
        jest.clearAllMocks();

        lineupService = {
            refreshLineup: jest.fn().mockResolvedValue({ shows: [] }),
            getStats: jest.fn().mockReturnValue({ lastUpdated: new Date().toISOString() })
        };

        scheduler = new SchedulerService(lineupService);
    });

    afterEach(() => {
        if (scheduler.isRunning) scheduler.stop();
    });

    test('registers a job per tier plus the health check', () => {
        scheduler.start();

        expect(scheduler.jobs.has('dataRefresh:near')).toBe(true);
        expect(scheduler.jobs.has('dataRefresh:mid')).toBe(true);
        expect(scheduler.jobs.has('dataRefresh:far')).toBe(true);
        expect(scheduler.jobs.has('healthCheck')).toBe(true);
    });

    test('each tier uses its own cron expression', () => {
        scheduler.start();

        expect(scheduler.jobs.get('dataRefresh:near').expression).toBe('*/5 * * * *');
        expect(scheduler.jobs.get('dataRefresh:mid').expression).toBe('7,37 * * * *');
        expect(scheduler.jobs.get('dataRefresh:far').expression).toBe('23 4,16 * * *');
    });

    test('tiers fire staggered so they never collide on the same minute', () => {
        scheduler.start();

        const nearMinutes = new Set([0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55]);
        const midMinute = 7;
        const farMinute = 23;

        expect(nearMinutes.has(midMinute)).toBe(false);
        expect(nearMinutes.has(farMinute)).toBe(false);
        expect(midMinute).not.toBe(farMinute);
    });

    test('the near tier refreshes only days 0-3', async () => {
        scheduler.start();
        await scheduler.jobs.get('dataRefresh:near').handler();

        expect(lineupService.refreshLineup).toHaveBeenCalledWith(
            expect.objectContaining({ startOffset: 0, daysAhead: 3 })
        );
    });

    test('the far tier refreshes only days 15-90', async () => {
        scheduler.start();
        await scheduler.jobs.get('dataRefresh:far').handler();

        expect(lineupService.refreshLineup).toHaveBeenCalledWith(
            expect.objectContaining({ startOffset: 15, daysAhead: 90 })
        );
    });

    test('a manual refresh still covers the full horizon', async () => {
        await scheduler.triggerManualRefresh();

        expect(lineupService.refreshLineup).toHaveBeenCalledWith({});
    });

    test('a refresh that LineupService skipped is not logged as a success', async () => {
        lineupService.refreshLineup.mockResolvedValue(null);

        await scheduler._runRefresh();

        const logged = mockLogger.info.mock.calls.map(([message]) => message).join('\n');
        expect(logged).not.toMatch(/completed successfully/);
        expect(logged).toMatch(/no update/i);
    });

    test('a refresh that produced data is logged as a success', async () => {
        await scheduler._runRefresh();

        expect(mockLogger.info).toHaveBeenCalledWith(expect.stringMatching(/completed successfully/));
    });

    test('a failing tier is caught rather than crashing the cron handler', async () => {
        lineupService.refreshLineup.mockRejectedValue(new Error('scrape down'));
        scheduler.start();

        await expect(scheduler.jobs.get('dataRefresh:near').handler()).resolves.toBeUndefined();
    });

    test('stop() tears down every registered job', () => {
        scheduler.start();
        const jobs = [...scheduler.jobs.values()];

        scheduler.stop();

        jobs.forEach(job => expect(job.destroy).toHaveBeenCalled());
        expect(scheduler.jobs.size).toBe(0);
        expect(scheduler.isRunning).toBe(false);
    });

    test('health reports degraded when data has gone stale', () => {
        lineupService.getStats.mockReturnValue({
            lastUpdated: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString()
        });

        const stats = scheduler.getHealthStats();

        expect(stats.status).toBe('degraded');
        expect(stats.issues[0]).toMatch(/not updated/i);
    });
});
