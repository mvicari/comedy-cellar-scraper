import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import * as schema from './schema'
import path from 'path'
import fs from 'fs'

// Database file location
const DB_PATH = process.env.DATABASE_URL || path.join(process.cwd(), 'data', 'comedy-cellar.db')
const MIGRATIONS_PATH = path.join(__dirname, './migrations')

// Ensure data directory exists
const dataDir = path.dirname(DB_PATH)
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true })
}

// Create SQLite connection
const sqlite = new Database(DB_PATH)

// Enable WAL mode for better concurrent performance
sqlite.pragma('journal_mode = WAL')
sqlite.pragma('synchronous = NORMAL')
sqlite.pragma('cache_size = 1000000')
sqlite.pragma('foreign_keys = ON')
sqlite.pragma('temp_store = MEMORY')

// Create Drizzle instance
export const db = drizzle(sqlite, { schema })

// Initialize database with migrations
export async function initializeDatabase() {
  try {
    console.log('Initializing database...')
    
    // Run migrations if migrations directory exists
    if (fs.existsSync(MIGRATIONS_PATH)) {
      console.log('Running database migrations...')
      migrate(db, { migrationsFolder: MIGRATIONS_PATH })
    }
    
    console.log('Database initialized successfully')
    return true
  } catch (error) {
    console.error('Failed to initialize database:', error)
    return false
  }
}

// Close database connection
export function closeDatabase() {
  sqlite.close()
}

// Database utilities
export const dbUtils = {
  // Get database file size
  getDbSize: () => {
    try {
      const stats = fs.statSync(DB_PATH)
      return stats.size
    } catch {
      return 0
    }
  },
  
  // Vacuum database to reclaim space
  vacuum: () => {
    sqlite.pragma('vacuum')
  },
  
  // Analyze database for query optimization
  analyze: () => {
    sqlite.pragma('analyze')
  },
  
  // Get database info
  getInfo: () => {
    const result = sqlite.pragma('database_list')
    const journalMode = sqlite.pragma('journal_mode')
    const cacheSize = sqlite.pragma('cache_size')
    const pageSize = sqlite.pragma('page_size')
    const pageCount = sqlite.pragma('page_count')
    
    return {
      path: DB_PATH,
      size: dbUtils.getDbSize(),
      journalMode: journalMode[0]?.journal_mode,
      cacheSize: cacheSize[0]?.cache_size,
      pageSize: pageSize[0]?.page_size,
      pageCount: pageCount[0]?.page_count,
      totalPages: pageCount[0]?.page_count * pageSize[0]?.page_size,
    }
  },
}

// Export the raw SQLite instance for advanced operations
export { sqlite }
export default db
