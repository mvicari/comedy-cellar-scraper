const ORIGINAL_ENV = process.env;

function loadConfig(overrides = {}) {
    jest.resetModules();
    process.env = { ...ORIGINAL_ENV };

    const managedVariables = [
        'NODE_ENV',
        'CORS_ALLOWED_ORIGINS',
        'PORT',
        'API_TIMEOUT',
        'API_RETRY_ATTEMPTS',
        'ANALYTICS_ENABLED',
        'ANALYTICS_MAX_ENTRIES',
        'CACHE_TIME_SECONDS',
        'CACHE_MAX_SIZE',
        'SCRAPE_DAYS_AHEAD',
        'SCRAPE_MIN_GAP_MS',
        'CRON_DATA_REFRESH_MID',
        'SCRAPE_ENRICH_RES_ALMOST',
        'SESSION_SECRETS',
        'SESSION_MAX_AGE_MS',
        'SESSION_CLEANUP_INTERVAL_MS',
        'ADMIN_ALLOWED_ORIGINS',
        'RATE_LIMIT_WINDOW_MS',
        'RATE_LIMIT_MAX_REQUESTS'
    ];

    for (const variable of managedVariables) {
        delete process.env[variable];
    }

    Object.assign(process.env, overrides);
    return require('../config/default');
}

afterAll(() => {
    process.env = ORIGINAL_ENV;
});

describe('environment configuration', () => {
    test('uses localhost CORS defaults in development when no origins are configured', () => {
        const config = loadConfig({ NODE_ENV: 'development' });

        expect(config.cors.allowedOrigins).toEqual([
            'http://localhost:3000',
            'http://localhost:8080',
            'http://127.0.0.1:3000'
        ]);
    });

    test('fails closed with no CORS origins in production', () => {
        const config = loadConfig({ NODE_ENV: 'production' });

        expect(config.cors.allowedOrigins).toEqual([]);
    });

    test('trims, normalizes, filters, and deduplicates configured CORS origins', () => {
        const config = loadConfig({
            CORS_ALLOWED_ORIGINS: ' https://Example.COM/ , ,http://localhost:4000,https://example.com '
        });

        expect(config.cors.allowedOrigins).toEqual([
            'https://example.com',
            'http://localhost:4000'
        ]);
    });

    test('rejects CORS entries that are not bare HTTP origins', () => {
        expect(() => loadConfig({ CORS_ALLOWED_ORIGINS: 'https://example.com/admin' }))
            .toThrow('CORS_ALLOWED_ORIGINS entries must be origins without paths or credentials');
    });

    test('parses session secret rotation and admin origins', () => {
        const config = loadConfig({
            SESSION_SECRETS: 'new-session-secret-with-at-least-32-bytes,old-session-secret-with-at-least-32-bytes',
            ADMIN_ALLOWED_ORIGINS: 'https://ccscraper.example',
            SESSION_MAX_AGE_MS: '900000'
        });

        expect(config.session).toMatchObject({
            cookieName: '__Host-cc_admin',
            secrets: [
                'new-session-secret-with-at-least-32-bytes',
                'old-session-secret-with-at-least-32-bytes'
            ],
            allowedOrigins: ['https://ccscraper.example'],
            maxAgeMs: 900000
        });
        expect(config.cors.allowedOrigins).toContain('https://ccscraper.example');
    });

    test('rejects short session signing secrets', () => {
        expect(() => loadConfig({ SESSION_SECRETS: 'too-short' }))
            .toThrow('every SESSION_SECRETS secret must be at least 32 bytes');
    });

    test('wires documented numeric and boolean settings without discarding zero retries', () => {
        const config = loadConfig({
            PORT: '4000',
            API_TIMEOUT: '2500',
            API_RETRY_ATTEMPTS: '0',
            ANALYTICS_ENABLED: 'false',
            ANALYTICS_MAX_ENTRIES: '25',
            CACHE_TIME_SECONDS: '45',
            CACHE_MAX_SIZE: '250',
            SCRAPE_DAYS_AHEAD: '60',
            SCRAPE_MIN_GAP_MS: '750',
            SCRAPE_ENRICH_RES_ALMOST: 'true',
            RATE_LIMIT_WINDOW_MS: '60000',
            RATE_LIMIT_MAX_REQUESTS: '20'
        });

        expect(config.server.port).toBe(4000);
        expect(config.api).toMatchObject({ timeout: 2500, retryAttempts: 0 });
        expect(config.analytics).toEqual({ enabled: false, maxEntries: 25 });
        expect(config.cache).toMatchObject({
            timeSeconds: 45,
            defaultTTL: 45000,
            maxEntries: 250,
            cleanupInterval: 45000
        });
        expect(config.scraping).toMatchObject({
            daysAhead: 60,
            minGapMs: 750,
            enrichReservationAlmost: true
        });
        expect(config.rateLimit).toEqual({ windowMs: 60000, maxRequests: 20 });
    });

    test('outbound politeness defaults', () => {
        const config = loadConfig({});

        expect(config.scraping.minGapMs).toBe(1000);
        expect(config.scraping).not.toHaveProperty('delayMs');
        expect(config.api.retryAttempts).toBe(1);
        expect(config.cron.dataRefreshMid).toBe('7 */2 * * *');
    });

    test.each([
        ['PORT', '0'],
        ['API_TIMEOUT', 'ten seconds'],
        ['CACHE_TIME_SECONDS', '0'],
        ['CACHE_MAX_SIZE', '-1'],
        ['SCRAPE_DAYS_AHEAD', '366'],
        ['SCRAPE_MIN_GAP_MS', '249'],
        ['RATE_LIMIT_MAX_REQUESTS', '0'],
        ['ANALYTICS_ENABLED', 'yes']
    ])('rejects invalid %s values instead of silently using defaults', (name, value) => {
        expect(() => loadConfig({ [name]: value })).toThrow(`Invalid configuration: ${name}`);
    });
});
