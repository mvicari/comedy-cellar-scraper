# AGENTS.md — Database Layer

SQLite database with Drizzle ORM for data persistence and querying.

---

## File Overview

**Directory**: `db/` contains schema, config, and migrations

| File | Lines | Purpose |
|------|-------|---------|
| `schema.js` | 120 | Drizzle ORM table definitions (7 tables) |
| `config.js` | 85 | SQLite connection, pragmas, pool config |
| `migrations/` | Varying | SQL migration files |

---

## Database Configuration

**File**: `db/config.js`

**Connection**:
```javascript
const drizzle = drizzle({
  schema: schema,
  connection: sqlite3('data/comedy-cellar.db')
});
```

**SQLite Optimizations**:
```javascript
// Write-Ahead Logging for better concurrency
pragma journal_mode = WAL;

// Less frequent fsync (faster writes, slightly less durable)
pragma synchronous = NORMAL;

// 32MB production cache ceiling (negative values are KiB)
pragma cache_size = -32768;

// Foreign key constraints
pragma foreign_keys = ON;

// 64MB production memory-mapped I/O
pragma mmap_size = 67108864;
```

**Connection Pool**: SQLite's default connection pooling used

---

## Schema Tables

**File**: `db/schema.js`

### Table: shows

**Purpose**: Store comedy show information

**Key Fields**:
```javascript
{
  id: text('id').primaryKey(), // format: "YYYY-MM-DD-HH:MM-venue"
  date: text('date').notNull(), // YYYY-MM-DD
  time: text('time').notNull(), // HH:MM AM/PM
  venue: text('venue').notNull(),
  location: text('location').notNull(), // macdougal | village | fbpc
  city: text('city').notNull(), // "New York"
  cityCode: text('cityCode').notNull(), // "nyc"
  title: text('title'), // Optional show title
  availability: text('availability').notNull(), // "available" | "waitlist" | "soldout"
  hasLineup: integer('hasLineup', { mode: 'boolean' }).notNull(),
  price: text('price'), // "$25-35" or null
  reservationUrl: text('reservationUrl'),
  soldOut: integer('soldOut', { mode: 'boolean' }).default(false),
  almostSoldOut: integer('almostSoldOut', { mode: 'boolean' }).default(false),
  note: text('note') // Special notes (e.g., "NYE event")
}
```

**Indexes**:
- Primary: `id`
- Performance: `date` (add more if queries slow)

---

### Table: comedians

**Purpose**: Comedian profiles and bios

**Key Fields**:
```javascript
{
  name: text('name').primaryKey(),
  bio: text('bio'), // Not displayed in UI (technical debt)
  website: text('website'),
  popularity: integer('popularity').default(0) // For future sorting
}
```

**Note**: Bio field exists but is not used in frontend

---

### Table: showComedians

**Purpose**: M2M relationship between shows and comedians

**Key Fields**:
```javascript
{
  showId: text('showId').references(() => shows.id).notNull(),
  comedianId: text('comedianId').references(() => comedians.name).notNull(),
  order: integer('order').notNull(), // Performance order
  isHeadliner: integer('isHeadliner', { mode: 'boolean' }).notNull()
}
```

**Indexes**:
- Performance: `showId` (add for faster lineup queries)

---

### Table: venues

**Purpose**: Venue information

**Key Fields**:
```javascript
{
  key: text('key').primaryKey(), // macdougal | village | fbpc
  name: text('name').notNull(),
  address: text('address'),
  capacity: integer('capacity'), // Not populated by scraper
  city: text('city').notNull(),
  cityCode: text('cityCode').notNull()
}
```

**Note**: Capacity field exists but scraper doesn't populate it

---

### Table: analytics

**Purpose**: User event tracking

**Key Fields**:
```javascript
{
  id: integer('id', { autoIncrement: true }).primaryKey(),
  sessionId: text('sessionId').notNull(),
  event: text('event').notNull(), // filter_applied, favorite_added, etc.
  data: text('data'), // JSON string
  timestamp: integer('timestamp', { mode: 'timestamp' }).default(sql`CURRENT_TIMESTAMP)
}
```

**Indexes**:
- Performance: `sessionId`, `timestamp`

---

### Table: cache

**Purpose**: API response caching with TTL

**Key Fields**:
```javascript
{
  key: text('key').primaryKey(), // API endpoint path + query
  data: text('data').notNull(), // Compressed JSON
  expiresAt: integer('expiresAt').notNull() // Unix timestamp
}
```

**Indexes**:
- Performance: `expiresAt` (for cleanup queries)

---

### Table: settings

**Purpose**: App configuration storage

**Key Fields**:
```javascript
{
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  type: text('type').notNull() // string | number | boolean
}
```

**Note**: Table exists but getSetting/setSetting methods not called by app

---

## Migration Workflow

**Generate**:
```bash
npm run db:generate
```
Creates migration in `db/migrations/` based on schema changes

**Apply**:
```bash
npm run db:migrate
```
Executes pending migrations sequentially

**Check Status**:
```bash
npm run db:check
```
Compares schema to database structure

**Studio**:
```bash
npm run db:studio
```
Opens Drizzle Studio GUI for visual database editing

---

## Query Patterns

### Using Drizzle ORM

**Select with joins**:
```javascript
const shows = await db.select()
  .from(schema.shows)
  .leftJoin(schema.showComedians, eq(schema.shows.id, schema.showComedians.showId))
  .leftJoin(schema.comedians, eq(schema.showComedians.comedianId, schema.comedians.name))
  .where(eq(schema.shows.date, date))
  .orderBy(asc(schema.shows.time))
  .all();
```

**Bulk insert**:
```javascript
await db.insert(schema.shows)
  .values(showsArray)
  .returning();
```

**Transaction** (used in DatabaseService):
```javascript
await db.transaction(async (tx) => {
  await tx.insert(schema.shows).values(shows);
  await tx.insert(schema.showComedians).values(lineups);
});
```

---

## Database File

**Location**: `data/comedy-cellar.db`

**Size**: ~4-5MB (with ~850 shows and full lineup data)

**Backup**: Backup before schema changes:
```bash
cp data/comedy-cellar.db data/comedy-cellar.db.backup
```

**Reset** (dev only):
```bash
rm data/comedy-cellar.db && npm run db:migrate
```

---

## Adding Tables or Fields

1. Update `db/schema.js` with new table/column
2. Run `npm run db:generate` to create migration
3. Run `npm run db:migrate` to apply
4. Update `services/DatabaseService.js` to query new fields
5. Add tests for new queries in `tests/services/DatabaseService.test.js`

**Avoid**: Direct schema manipulation with SQL (use Drizzle migrations)

---

## Performance Notes

### Current Indexes
- Primary keys on all tables
- `shows.date` index for date filtering

### Recommended Additions
1. **Compound index** on shows: `(date, location)` for combined filters
2. **Partial index** on shows: `(date, availability)` for upcoming-only queries
3. **showComedians.showId** for faster lineup joins

### Query Optimizations
- Use `select().limit()` instead of fetching all
- Prefer `.where()` over filtering in JavaScript
- Use specific column selection over `*`
