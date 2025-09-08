/**
 * Configuration module for Comedy Cellar Scraper
 */

const config = {
    // Server configuration
    server: {
        port: process.env.PORT || 3000,
        host: process.env.HOST || 'localhost',
        environment: process.env.NODE_ENV || 'development'
    },

    // API configuration
    api: {
        comedyCellar: {
            baseUrl: 'https://www.comedycellar.com',
            apiUrl: 'https://www.comedycellar.com/reservations/api',
            timeout: 10000,
            retries: 3,
            retryDelay: 2000
        }
    },

    // Scraping configuration
    scraper: {
        daysAhead: 30,
        rateLimitDelay: 1000,
        maxRetries: 3,
        cacheTimeSeconds: 300 // 5 minutes
    },

    // WebSocket configuration
    websocket: {
        heartbeatInterval: 30000, // 30 seconds
        reconnectDelay: 5000,
        maxReconnectAttempts: 5
    },

    // Cron configuration
    cron: {
        dataRefresh: '*/5 * * * *', // Every 5 minutes
        cacheCleanup: '0 2 * * *' // Daily at 2 AM
    },

    // Database/cache configuration
    storage: {
        cacheDir: './cache',
        logDir: './logs',
        maxCacheSize: 100 * 1024 * 1024 // 100MB
    },

    // CORS configuration
    cors: {
        origin: process.env.NODE_ENV === 'production'
            ? ['https://yourdomain.com']
            : ['http://localhost:3000', 'http://127.0.0.1:3000'],
        credentials: true,
        methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With']
    },

    // Security configuration
    security: {
        helmet: {
            contentSecurityPolicy: {
                directives: {
                    defaultSrc: ["'self'"],
                    styleSrc: ["'self'", "'unsafe-inline'", "https://cdnjs.cloudflare.com"],
                    scriptSrc: ["'self'", "https://cdnjs.cloudflare.com"],
                    fontSrc: ["'self'", "https://cdnjs.cloudflare.com"],
                    imgSrc: ["'self'", "data:", "https://www.comedycellar.com"],
                    connectSrc: ["'self'", "wss:", "ws:", "https://www.comedycellar.com"]
                }
            },
            hsts: {
                maxAge: 31536000,
                includeSubDomains: true,
                preload: true
            }
        }
    },

    // Logging configuration
    logging: {
        level: process.env.LOG_LEVEL || 'info',
        format: process.env.LOG_FORMAT || 'combined',
        file: {
            enabled: true,
            filename: './logs/app.log',
            maxsize: '10m',
            maxFiles: 5
        }
    }
};

module.exports = config;

