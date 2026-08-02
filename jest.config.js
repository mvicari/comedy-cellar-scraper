module.exports = {
    testEnvironment: 'node',
    coverageDirectory: 'coverage',
    collectCoverageFrom: [
        'config/**/*.js',
        'lib/**/*.js',
        'middleware/**/*.js',
        'routes/**/*.js',
        'scraper/**/*.js',
        'services/**/*.js',
        'utils/**/*.js',
        'comprehensive-scraper.js',
        'server.js',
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
    coverageThreshold: {
        global: {
            // Broad production-code baseline. Raise incrementally toward 70%.
            branches: 50,
            functions: 50,
            lines: 50,
            statements: 50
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
