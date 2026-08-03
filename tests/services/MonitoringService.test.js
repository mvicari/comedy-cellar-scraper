jest.mock('../../utils/logger', () => ({
    child: () => ({
        info: jest.fn(),
        error: jest.fn(),
        debug: jest.fn(),
        warn: jest.fn()
    })
}));

jest.mock('../../services/DatabaseService', () => ({
    getInstance: jest.fn(() => ({
        getStats: jest.fn().mockResolvedValue({ shows: 1 })
    }))
}));

const MonitoringService = require('../../services/MonitoringService');

function createRequest(url = '/api/lineup') {
    return {
        method: 'GET',
        url,
        ip: '127.0.0.1',
        get: jest.fn(() => 'jest')
    };
}

function createResponse(statusCode) {
    return { statusCode };
}

describe('MonitoringService', () => {
    let service;

    beforeEach(() => {
        jest.useFakeTimers();
        service = new MonitoringService();
    });

    afterEach(() => {
        service.stop();
        jest.useRealTimers();
    });

    test('owns idempotent maintenance timers and stops them cleanly', () => {
        expect(service.metricCollectionTimer).not.toBeNull();
        expect(service.cleanupTimer).not.toBeNull();
        expect(jest.getTimerCount()).toBe(2);

        service.startMetricCollection();
        expect(jest.getTimerCount()).toBe(2);

        service.stop();
        expect(service.metricCollectionTimer).toBeNull();
        expect(service.cleanupTimer).toBeNull();
        expect(jest.getTimerCount()).toBe(0);

        service.stop();
        expect(jest.getTimerCount()).toBe(0);
    });

    test('reports live uptime before the first periodic collection tick', async () => {
        jest.advanceTimersByTime(5000);

        expect(service.getMetrics()).toMatchObject({
            uptime: 5000,
            uptime_seconds: 5,
            uptime_human: '5s'
        });
        await expect(service.getHealthCheck()).resolves.toMatchObject({ uptime: 5000 });
    });

    test('keeps client errors visible without generating server error alerts', async () => {
        service.trackRequest(createRequest('/.git/config'), createResponse(404), 12);
        service.collectSystemMetrics();

        const performance = service.getPerformanceStats();
        expect(performance.requests.errors).toBe(1);
        expect(performance.requests.clientErrors).toBe(1);
        expect(performance.requests.serverErrors).toBe(0);
        expect(performance.requests.serverErrorRate).toBe(0);
        expect(performance.recentErrors).toHaveLength(1);
        expect(performance.alerts.filter(alert => alert.type === 'high_error_rate')).toHaveLength(0);

        const health = await service.getHealthCheck();
        expect(health.checks.errorRate.status).toBe('healthy');
    });

    test('uses server errors for health and alert thresholds', () => {
        service.trackRequest(createRequest('/api/lineup'), createResponse(500), 12);
        service.collectSystemMetrics();

        const performance = service.getPerformanceStats();
        const errorRateAlerts = performance.alerts.filter(alert => alert.type === 'high_error_rate');
        expect(performance.requests.serverErrors).toBe(1);
        expect(performance.requests.serverErrorRate).toBe(1);
        expect(errorRateAlerts).toHaveLength(1);
        expect(errorRateAlerts[0].type).toBe('high_error_rate');
    });
});
