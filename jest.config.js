module.exports = {
    testEnvironment: 'node',
    coverageDirectory: 'coverage',

    // Cover the code that actually breaks. This previously scoped to lib/ and utils/
    // only, which excluded the services, routes, and scraper modules where the real
    // logic lives — so the numbers described almost none of the app.
    collectCoverageFrom: [
        'lib/**/*.js',
        'utils/**/*.js',
        'services/**/*.js',
        'routes/**/*.js',
        'scraper/**/*.js',
        'middleware/**/*.js',
        'config/**/*.js',
        'constants/**/*.js',
        'comprehensive-scraper.js',
        '!**/node_modules/**',
        '!**/tests/**'
    ],
    testMatch: [
        '**/tests/**/*.test.js',
        '**/tests/**/*.spec.js'
    ],
    testPathIgnorePatterns: [
        '/node_modules/'
    ],

    // Thresholds are a ratchet, not an aspiration. The previous config demanded 70%
    // against a 25% reality and was never run in CI, so it silently meant nothing.
    // These sit just under current coverage: raise them as coverage improves, and
    // never lower them to make a build pass.
    coverageThreshold: {
        global: {
            branches: 28,
            functions: 30,
            lines: 30,
            statements: 30
        }
    },
    moduleDirectories: [
        'node_modules',
        'lib',
        'utils'
    ],
    verbose: true,
    testTimeout: 10000
};
