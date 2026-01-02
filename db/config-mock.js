// Mock database for development when better-sqlite3 fails to compile
const path = require('path');

console.warn('='.repeat(80));
console.warn('WARNING: Using MOCK database - better-sqlite3 failed to load');
console.warn('Database operations will be no-ops. Server runs in limited mode.');
console.warn('='.repeat(80));

// Mock database instance
const mockDb = {
    select: () => ({
        from: () => ({
            where: () => ({
                limit: () => [],
                all: () => []
            }),
            all: () => []
        }),
        all: () => []
    }),
    insert: () => ({
        values: () => ({
            returning: () => [],
            run: () => {}
        })
    }),
    update: () => ({
        set: () => ({
            where: () => ({
                run: () => {}
            })
        })
    }),
    delete: () => ({
        where: () => ({
            run: () => {}
        })
    })
};

// Mock SQLite connection
const mockSqlite = {
    pragma: () => [],
    close: () => {},
    prepare: () => ({
        run: () => {},
        get: () => null,
        all: () => []
    })
};

// Mock database initialization
async function initializeDatabase() {
    console.log('Mock database initialized (no-op)');
    return true;
}

// Mock close function
function closeDatabase() {
    console.log('Mock database closed (no-op)');
}

// Mock utilities
const dbUtils = {
    getDbSize: () => 0,
    vacuum: () => {},
    analyze: () => {},
    getInfo: () => ({
        path: 'mock',
        size: 0,
        journalMode: 'mock',
        cacheSize: 0,
        pageSize: 0,
        pageCount: 0,
        totalPages: 0
    })
};

module.exports = {
    db: mockDb,
    initializeDatabase,
    closeDatabase,
    dbUtils,
    sqlite: mockSqlite
};
