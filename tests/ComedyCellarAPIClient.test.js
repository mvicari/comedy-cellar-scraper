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
            const futureExpiry = new Date(Date.now() + 24 * 60 * 60 * 1000).toUTCString();
            const cookieString = `sessionid=abc123; Expires=${futureExpiry}; Path=/`;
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
            const maxExpected = initialDelay * (1 + client.rateLimiter.jitterRange / 2);
            expect(client.rateLimiter.adaptiveDelay).toBeLessThanOrEqual(maxExpected);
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
