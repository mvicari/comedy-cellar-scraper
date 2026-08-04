/**
 * CORS allowlist regression tests.
 *
 * The original config read:
 *   (process.env.CORS_ALLOWED_ORIGINS || '').split(',').filter(Boolean) || [ ...devOrigins ]
 *
 * `[].filter(Boolean)` returns `[]`, which is truthy, so the right-hand fallback was
 * unreachable — an unset env var produced an EMPTY allowlist and every cross-origin
 * request was rejected, in development as well as production.
 */
describe('config.cors.allowedOrigins', () => {
    const ORIGINAL_ENV = process.env;

    /** Re-require config with a clean module registry under the given env. */
    const loadConfig = (env) => {
        jest.resetModules();
        process.env = { ...ORIGINAL_ENV, ...env };
        delete process.env.CORS_ALLOWED_ORIGINS;
        if (env.CORS_ALLOWED_ORIGINS !== undefined) {
            process.env.CORS_ALLOWED_ORIGINS = env.CORS_ALLOWED_ORIGINS;
        }
        return require('../config/default');
    };

    afterEach(() => {
        process.env = ORIGINAL_ENV;
        jest.resetModules();
    });

    test('falls back to localhost origins in development when unset', () => {
        const config = loadConfig({ NODE_ENV: 'development' });

        expect(config.cors.allowedOrigins).toContain('http://localhost:3000');
        expect(config.cors.allowedOrigins.length).toBeGreaterThan(0);
    });

    test('stays empty in production when unset (deny cross-origin by default)', () => {
        const config = loadConfig({ NODE_ENV: 'production' });

        expect(config.cors.allowedOrigins).toEqual([]);
    });

    test('uses the env allowlist when provided', () => {
        const config = loadConfig({
            NODE_ENV: 'production',
            CORS_ALLOWED_ORIGINS: 'https://ccscraper.littlebrain.one,https://example.com'
        });

        expect(config.cors.allowedOrigins).toEqual([
            'https://ccscraper.littlebrain.one',
            'https://example.com'
        ]);
    });

    test('trims whitespace and ignores empty entries', () => {
        const config = loadConfig({
            NODE_ENV: 'production',
            CORS_ALLOWED_ORIGINS: ' https://a.test , ,https://b.test, '
        });

        expect(config.cors.allowedOrigins).toEqual(['https://a.test', 'https://b.test']);
    });

    test('an all-empty env value still falls back in development', () => {
        // The exact shape that used to produce a silently empty allowlist.
        const config = loadConfig({ NODE_ENV: 'development', CORS_ALLOWED_ORIGINS: ',,,' });

        expect(config.cors.allowedOrigins).toContain('http://localhost:3000');
    });
});
