const Database = require('better-sqlite3');
const { drizzle } = require('drizzle-orm/better-sqlite3');
const { migrate } = require('drizzle-orm/better-sqlite3/migrator');
const schema = require('./schema');
const path = require('path');
const fs = require('fs');
const { parseInteger } = require('../config/env');

// Database file location
const DB_PATH = process.env.DATABASE_URL || path.join(process.cwd(), 'data', 'comedy-cellar.db');
const MIGRATIONS_PATH = path.join(__dirname, './migrations');

const isProduction = process.env.NODE_ENV === 'production';
const isBuildTime = process.env.DEPLOYMENT_MODE === 'build';
const cacheSizeKb = parseInteger('DB_CACHE_SIZE_KB', isProduction ? 32768 : 40960, {
    min: 1024,
    max: 262144
});
const mmapSizeBytes = parseInteger('DB_MMAP_SIZE_BYTES', isProduction ? 67108864 : 268435456, {
    min: 0,
    max: 268435456
});

// Ensure data directory exists with appropriate permissions
const dataDir = path.dirname(DB_PATH);
if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true, mode: isProduction ? 0o700 : undefined });
}

// Create SQLite connection
const sqlite = new Database(DB_PATH);

// Set secure file permissions in production
if (isProduction) {
    try {
        fs.chmodSync(DB_PATH, 0o600);
    } catch (error) {
        console.warn('Failed to set database file permissions:', error.message);
    }
}

// Enable WAL mode for better concurrent performance
sqlite.pragma('journal_mode = WAL');
sqlite.pragma('synchronous = NORMAL');
// Negative cache_size values are KiB. Keep the production ceiling bounded on
// small hosts instead of allowing a positive page count to grow into gigabytes.
sqlite.pragma(`cache_size = -${cacheSizeKb}`);
sqlite.pragma('foreign_keys = ON');
sqlite.pragma('temp_store = MEMORY');
sqlite.pragma(`mmap_size = ${mmapSizeBytes}`);
sqlite.pragma('page_size = 4096'); // Standard page size

// Create Drizzle instance
const db = drizzle(sqlite, { schema });

// Initialize database with migrations
async function initializeDatabase() {
    try {
        console.log('Initializing database...');

        // Skip database operations during Docker build to prevent resource exhaustion
        if (isBuildTime) {
            console.log('Build detected - skipping database migrations and operations');
            return true; // Return success immediately without opening database
        }

        // Run migrations if migrations directory exists
        if (fs.existsSync(MIGRATIONS_PATH)) {
            console.log('Running database migrations...');
            migrate(db, { migrationsFolder: MIGRATIONS_PATH });
        }

        console.log('Database initialized successfully');
        return true;
    } catch (error) {
        console.error('Failed to initialize database:', error);
        return false;
    }
}

// Close database connection
function closeDatabase() {
    sqlite.close();
}

// Database utilities
const dbUtils = {
    // Get database file size
    getDbSize: () => {
        try {
            const stats = fs.statSync(DB_PATH);
            return stats.size;
        } catch {
            return 0;
        }
    },

    // Vacuum database to reclaim space
    vacuum: () => {
        sqlite.pragma('vacuum');
    },

    // Analyze database for query optimization
    analyze: () => {
        sqlite.pragma('analyze');
    },

    // Get database info
    getInfo: () => {
        const journalMode = sqlite.pragma('journal_mode');
        const cacheSize = sqlite.pragma('cache_size');
        const pageSize = sqlite.pragma('page_size');
        const pageCount = sqlite.pragma('page_count');

        return {
            path: DB_PATH,
            size: dbUtils.getDbSize(),
            journalMode: journalMode[0]?.journal_mode,
            cacheSize: cacheSize[0]?.cache_size,
            pageSize: pageSize[0]?.page_size,
            pageCount: pageCount[0]?.page_count,
            totalPages: pageCount[0]?.page_count * pageSize[0]?.page_size
        };
    }
};

// Export everything for CommonJS
module.exports = {
    db,
    initializeDatabase,
    closeDatabase,
    dbUtils,
    sqlite
};
