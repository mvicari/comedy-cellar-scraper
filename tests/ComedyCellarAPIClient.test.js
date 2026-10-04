const ComedyCellarAPIClient = require('../lib/ComedyCellarAPIClient');

describe('ComedyCellarAPIClient', () => {
    let client;

    beforeEach(() => {
        client = new ComedyCellarAPIClient();
    });

    describe('Session Management', () => {
        test('should initialize with no session', () => {
            expect(client.sessionCookies).toBeNull();
            expect(client.isSessionValid()).toBe(false);
        });

        test('should parse cookie expiry correctly', () => {
            const futureDate = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toUTCString();
            const cookieString = `sessionid=abc123; Expires=${futureDate}; Path=/`;
            const expiry = client.parseCookieExpiry(cookieString);
            expect(expiry).toBeGreaterThan(Date.now());
        });

        test('should update session health on success', () => {
            client.updateSessionHealth(true);
            expect(client.sessionHealth.consecutiveFailures).toBe(0);
            expect(client.sessionHealth.isValid).toBe(true);
        });

        test('should update session health on failure', () => {
            client.updateSessionHealth(false);
            expect(client.sessionHealth.consecutiveFailures).toBe(1);

            // Multiple failures should invalidate session
            client.updateSessionHealth(false);
            client.updateSessionHealth(false);
            expect(client.sessionHealth.isValid).toBe(false);
        });
    });

    describe('Rate Limiting', () => {
        test('should update rate limit delay on success', () => {
            const initialDelay = client.rateLimiter.adaptiveDelay;
            client.updateRateLimitDelay(true);
            expect(client.rateLimiter.adaptiveDelay).toBeLessThanOrEqual(initialDelay * 1.3);
        });

        test('should update rate limit delay on failure', () => {
            const initialDelay = client.rateLimiter.adaptiveDelay;
            client.updateRateLimitDelay(false);
            expect(client.rateLimiter.adaptiveDelay).toBeGreaterThanOrEqual(initialDelay);
        });

        test('should not exceed max delay', () => {
            // Simulate multiple failures
            for (let i = 0; i < 10; i++) {
                client.updateRateLimitDelay(false);
            }
            expect(client.rateLimiter.adaptiveDelay).toBeLessThanOrEqual(client.rateLimiter.maxDelay * 1.3);
        });
    });

    describe('Circuit Breaker', () => {
        test('should start in CLOSED state', () => {
            expect(client.circuitBreaker.state).toBe('CLOSED');
            expect(client.canMakeRequest()).toBe(true);
        });

        test('should open circuit after threshold failures', () => {
            for (let i = 0; i < client.circuitBreaker.failureThreshold; i++) {
                client.recordRequestResult(false);
            }
            expect(client.circuitBreaker.state).toBe('OPEN');
            expect(client.canMakeRequest()).toBe(false);
        });

        test('should reset failure count on success', () => {
            client.recordRequestResult(false);
            client.recordRequestResult(false);
            expect(client.circuitBreaker.failureCount).toBe(2);

            client.recordRequestResult(true);
            expect(client.circuitBreaker.failureCount).toBe(0);
        });
    });

    describe('Data Transformation', () => {
        test('should detect special shows correctly', () => {
            const specialShow = {
                note: 'IMPORTANT MESSAGE: This is a special one-man show',
                comedians: [{ name: 'John Doe' }]
            };
            expect(client.detectSpecialShow(specialShow)).toBe(true);

            const regularShow = {
                comedians: [
                    { name: 'John Doe' },
                    { name: 'Jane Smith' }
                ]
            };
            expect(client.detectSpecialShow(regularShow)).toBe(false);
        });

        test('should format time correctly', () => {
            expect(client.formatTime('19:00:00')).toBe('7:00 pm');
            expect(client.formatTime('00:30:00')).toBe('12:30 am');
            expect(client.formatTime('12:00:00')).toBe('12:00 pm');
            expect(client.formatTime('13:45:00')).toBe('1:45 pm');
        });

        test('should extract show title correctly', () => {
            const show = {
                description: '7:00 pm Work In Progress Show'
            };
            const title = client.extractShowTitle(show);
            expect(title).toBe('Work In Progress Show');
        });

        test('should fix typos in show titles', () => {
            const show = {
                description: 'Work In Progresso Show'
            };
            const title = client.extractShowTitle(show);
            expect(title).toBe('Work In Progress Show');
        });
    });

    describe('Data Quality Assessment', () => {
        test('should calculate data quality correctly', () => {
            const goodData = {
                shows: [{
                    id: '123',
                    date: '2025-01-15',
                    time: '8:00 pm',
                    location: 'Comedy Cellar',
                    cover: 20,
                    available: 50,
                    max: 100,
                    comedians: [{ name: 'John Doe' }]
                }]
            };

            const quality = client.calculateDataQuality(goodData);
            expect(quality).toBeGreaterThan(0.5);
        });

        test('should return 0 quality for empty data', () => {
            const emptyData = { shows: [] };
            const quality = client.calculateDataQuality(emptyData);
            expect(quality).toBe(0);
        });
    });
});

describe('API Stats', () => {
    let client;

    beforeEach(() => {
        client = new ComedyCellarAPIClient();
    });

    test('should track API stats correctly', () => {
        expect(client.apiStats.totalRequests).toBe(0);
        expect(client.apiStats.successRate).toBe(0);
    });

    test('should get session info', () => {
        const info = client.getSessionInfo();
        expect(info).toHaveProperty('hasSession');
        expect(info).toHaveProperty('sessionValid');
        expect(info.hasSession).toBe(false);
        expect(info.sessionValid).toBe(false);
    });

    test('should get circuit breaker info', () => {
        const info = client.getCircuitBreakerInfo();
        expect(info).toHaveProperty('state');
        expect(info).toHaveProperty('failureCount');
        expect(info.state).toBe('CLOSED');
    });

    test('should get fallback optimizer info', () => {
        const info = client.getFallbackOptimizerInfo();
        expect(info).toHaveProperty('dateSuccessRates');
        expect(info).toHaveProperty('hybridMode');
        expect(info.hybridMode).toBe(false);
    });
});

describe('ComedyCellarAPIClient concurrency and fallback bookkeeping', () => {
    const axios = require('axios');
    let client;

    beforeEach(() => {
        client = new ComedyCellarAPIClient();
    });

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    test('rate limiter spaces concurrent callers instead of releasing them together', async () => {
        jest.useFakeTimers();
        jest.setSystemTime(100000);
        client.rateLimiter.adaptiveDelay = 1000;
        client.rateLimiter.lastRequestTime = 0;

        const done = [];
        const calls = [0, 1, 2].map(i => client.enforceRateLimit().then(() => done.push(i)));

        // Slots are reserved synchronously: now, now+1s, now+2s
        expect(client.rateLimiter.lastRequestTime).toBe(102000);
        await jest.advanceTimersByTimeAsync(0);
        expect(done).toEqual([0]);
        await jest.advanceTimersByTimeAsync(1000);
        expect(done).toEqual([0, 1]);
        await jest.advanceTimersByTimeAsync(1000);
        await Promise.all(calls);
        expect(done).toEqual([0, 1, 2]);
    });

    test('concurrent requests share one session bootstrap and send only name=value cookies', async () => {
        jest.spyOn(global, 'setTimeout').mockImplementation(callback => {
            callback();
            return 0;
        });
        client.enforceRateLimit = jest.fn().mockResolvedValue();

        const get = jest.fn(async () => ({
            headers: { 'set-cookie': ['sid=abc; Path=/; HttpOnly', 'cf=xyz; Path=/; Secure'] }
        }));
        const sessions = [];
        jest.spyOn(axios, 'create').mockImplementation(() => {
            const session = {
                defaults: { headers: {} },
                get,
                post: jest.fn(async (url, body) => (url === '/header'
                    ? { status: 200, data: { data: { header: 'token' } } }
                    : { status: 200, data: { message: 'Ok', data: { showInfo: { date: body.date, shows: [] } } } }))
            };
            sessions.push(session);
            return session;
        });

        await Promise.all([
            client.getShowsForDate('2099-01-01'),
            client.getShowsForDate('2099-01-02'),
            client.getShowsForDate('2099-01-03')
        ]);

        expect(get).toHaveBeenCalledTimes(1);
        expect(sessions).toHaveLength(3);
        sessions.forEach(session => expect(session.defaults.headers.Cookie).toBe('sid=abc; cf=xyz'));
    });

    test('a 0% date is skipped, but re-probed once the retry window has passed', () => {
        const date = '2099-01-01';
        client.fallbackOptimizer.dateSuccessRate.set(date, 0);
        client.fallbackOptimizer.dateLastFailure.set(date, Date.now());
        // `|| 1.0` used to read an exact 0 as a perfect success rate
        expect(client.shouldAttemptAPI(date)).toBe(false);

        client.fallbackOptimizer.dateLastFailure.set(date, Date.now() - client.fallbackOptimizer.dateRetryAfterMs - 1);
        expect(client.shouldAttemptAPI(date)).toBe(true);
    });

    test('repeated failures record a failure time and past dates are pruned', () => {
        client.fallbackOptimizer.dateSuccessRate.set('2020-01-01', 0.5);
        client.fallbackOptimizer.dateLastFailure.set('2020-01-01', 1);

        for (let i = 0; i < 6; i++) client.updateDateSuccessRate('2099-01-01', false);
        expect(client.shouldAttemptAPI('2099-01-01')).toBe(false);
        expect(client.fallbackOptimizer.dateSuccessRate.has('2020-01-01')).toBe(false);
        expect(client.fallbackOptimizer.dateLastFailure.has('2020-01-01')).toBe(false);

        client.updateDateSuccessRate('2099-01-01', true);
        expect(client.fallbackOptimizer.dateLastFailure.has('2099-01-01')).toBe(false);
    });
});
