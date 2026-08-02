const scheduledJobs = [];

jest.mock('node-cron', () => ({
    schedule: jest.fn((expression, callback, options) => {
        const job = {
            expression,
            callback,
            options,
            start: jest.fn(),
            destroy: jest.fn(),
            nextDate: new Date('2026-08-03T12:00:00Z')
        };
        scheduledJobs.push(job);
        return job;
    })
}));

jest.mock('../../config', () => ({
    cron: {
        dataRefresh: '*/5 * * * *',
        healthCheck: '*/10 * * * *'
    }
}));

jest.mock('../../utils/logger', () => ({
    child: () => ({
        info: jest.fn(),
        error: jest.fn(),
        debug: jest.fn(),
        warn: jest.fn()
    })
}));

const cron = require('node-cron');
const SchedulerService = require('../../services/SchedulerService');

describe('SchedulerService', () => {
    beforeEach(() => {
        scheduledJobs.length = 0;
        jest.clearAllMocks();
    });

    test('starts each job once, reports next runs, and destroys jobs on stop', () => {
        const service = new SchedulerService({ getStats: () => ({}) });

        service.start();
        service.start();

        expect(cron.schedule).toHaveBeenCalledTimes(2);
        expect(cron.schedule).toHaveBeenNthCalledWith(1, '*/5 * * * *', expect.any(Function), {
            scheduled: false
        });
        expect(cron.schedule).toHaveBeenNthCalledWith(2, '*/10 * * * *', expect.any(Function), {
            scheduled: false
        });
        expect(scheduledJobs.every(job => job.start.mock.calls.length === 1)).toBe(true);
        expect(service.getStats()).toEqual({
            isRunning: true,
            jobs: ['dataRefresh', 'healthCheck'],
            nextRuns: {
                dataRefresh: '2026-08-03T12:00:00.000Z',
                healthCheck: '2026-08-03T12:00:00.000Z'
            }
        });

        service.stop();
        service.stop();
        expect(scheduledJobs.every(job => job.destroy.mock.calls.length === 1)).toBe(true);
        expect(service.getStats()).toEqual({ isRunning: false, jobs: [], nextRuns: {} });
    });

    test('runs scheduled and manual refreshes through the supplied lineup service', async () => {
        const lineupService = {
            state: { lastUpdated: '2026-08-02T12:00:00Z' },
            refreshLineup: jest.fn().mockResolvedValue(undefined),
            getStats: jest.fn(() => ({ lastUpdated: '2026-08-02T12:00:00Z' }))
        };
        const service = new SchedulerService(lineupService);
        service.scheduleDataRefresh();

        await scheduledJobs[0].callback();
        await expect(service.triggerManualRefresh()).resolves.toEqual({
            success: true,
            lastUpdated: '2026-08-02T12:00:00Z'
        });
        expect(lineupService.refreshLineup).toHaveBeenCalledTimes(2);
    });

    test('contains scheduled refresh failures and rejects invalid manual refreshes', async () => {
        const service = new SchedulerService(null);
        service.scheduleDataRefresh();

        await expect(scheduledJobs[0].callback()).resolves.toBeUndefined();
        await expect(service.triggerManualRefresh()).rejects.toThrow(
            'LineupService not available or missing refreshLineup method'
        );
    });

    test('reports unavailable and stale lineup states without misclassifying fresh data', () => {
        expect(new SchedulerService(null).getHealthStats()).toMatchObject({
            status: 'unhealthy',
            issues: ['Lineup service not available']
        });

        const now = Date.now();
        jest.spyOn(Date, 'now').mockReturnValue(now);
        const stale = new SchedulerService({
            getStats: () => ({ lastUpdated: new Date(now - 2 * 60 * 60 * 1000).toISOString() })
        });
        expect(stale.getHealthStats()).toMatchObject({ status: 'degraded' });
        expect(stale.getHealthStats().issues[0]).toContain('2.0 hours');

        const fresh = new SchedulerService({
            getStats: () => ({ lastUpdated: new Date(now - 5 * 60 * 1000).toISOString() })
        });
        expect(fresh.getHealthStats()).toMatchObject({ status: 'healthy', issues: [] });
    });

    test('health job logs unhealthy checks and contains unexpected errors', () => {
        const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
        const service = new SchedulerService(null);
        service.scheduleHealthCheck();
        scheduledJobs[0].callback();
        expect(consoleError).toHaveBeenCalledWith('🚨 Health check failed:', ['Lineup service not available']);

        jest.spyOn(service, 'getHealthStats').mockImplementation(() => {
            throw new Error('health exploded');
        });
        scheduledJobs[0].callback();
        expect(consoleError).toHaveBeenCalledWith('❌ Health check error:', expect.any(Error));
    });
});
