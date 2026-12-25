module.exports = {
    testEnvironment: 'node',
    // Jest on Node 22 needs CommonJS for Cheerio's ESM-only parser dependencies.
    transformIgnorePatterns: [
        '/node_modules/(?!(?:domutils-patched|dom-serializer|domhandler|domelementtype|css-what|parse5|entities)/)'
    ],
    transform: {
        '/node_modules/.+\\.js$': ['babel-jest', {
            plugins: ['@babel/plugin-transform-export-namespace-from', '@babel/plugin-transform-modules-commonjs']
        }],
        '^.+\\.js$': 'babel-jest'
    },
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
