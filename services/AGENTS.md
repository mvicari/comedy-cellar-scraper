# AGENTS.md — Services Layer

Business logic layer that orchestrates data acquisition, caching, scheduling, and real-time updates.

---

## Service Overview

**Directory**: `services/` contains 7 service modules totaling ~2,400 lines

| File | Lines | Purpose |
|------|-------|---------|
| `LineupService.js` | 409 | Main data facade, cache orchestration |
| `DatabaseService.js` | 548 | Drizzle ORM queries, transactions |
| `CacheService.js` | 333 | Memory + DB cache with TTL |
| `MonitoringService.js` | 417 | Health checks, metrics aggregation |
| `SchedulerService.js` | 278 | Cron job management |
| `ValidationService.js` | 329 | Joi schema definitions, validation |
| `WebSocketService.js` | 110 | Real-time update broadcasting |

---

## Core Patterns

### Service Initialization

All services export a factory function returning a configured instance:

```javascript
const DatabaseService = require('./services/DatabaseService');

module.exports = DatabaseService({
  logger: require('../utils/logger').child('DatabaseService'),
  dbConfig: require('../db/config')
});
```

### Error Handling Pattern

Services throw domain-specific errors with context:

```javascript
// In service method
if (!show) {
  throw new Error(`Show not found: ${showId}`);
}

// In route handler
try {
  const data = await LineupService.getLineup(filters);
  res.json(data);
} catch (error) {
  res.status(500).json({ error: error.message });
}
```

### Logging Pattern

```javascript
const logger = require('../utils/logger').child('ServiceName');
logger.info('Operation completed', { duration: ms, resultCount: n });
```

---

## LineupService (services/LineupService.js)

**Purpose**: Main facade for lineup data acquisition and filtering

**Key Methods**:
- `getLineup(filters)` - Returns shows with optional date/location/source filters
- `refreshLineup()` - Triggers async scraper via forked process
- `getLineupStats()` - Returns show counts by status/venue

**Cache Strategy**: Memory → DB → fallback with 15-minute TTL

**Dependencies**: `ComprehensiveComedyCellarScraper`, `DatabaseService`, `CacheService`

**Critical Pattern**: Request deduplication prevents concurrent scraper runs using in-progress promises map

---

## DatabaseService (services/DatabaseService.js)

**Purpose**: Drizzle ORM query abstraction with transaction support

**Key Methods**:
- `getShows(filters)` - Queries shows with joins to comedians/venues
- `insertShows(shows)` - Atomic bulk insert (400+ shows in single transaction)
- `updateShow(showId, data)` - Partial updates
- `getComedianIds(names)` - Batch comedian lookup
- `getVenueId(key)` - Venue resolution

**Performance Pattern**: Uses `db.insert()` for bulk operations instead of sequential single inserts

**Dependencies**: `db` (Drizzle instance), `logger`

---

## CacheService (services/CacheService.js)

**Purpose**: Multi-tier caching (memory + persistent DB cache table)

**Key Methods**:
- `get(key)` - Returns cached value or null
- `set(key, value, ttl)` - Sets memory and DB cache
- `invalidate(pattern)` - Clears matching cache entries
- `warmUp(keys)` - Preloads frequent keys on startup

**TTL Strategy**:
- API responses: 15 minutes
- Static assets: 1 hour
- Derived data: 30 minutes

**Persistence**: Cache survives restart via DB `cache` table

---

## MonitoringService (services/MonitoringService.js)

**Purpose**: Health checks and metrics aggregation

**Key Methods**:
- `getHealth()` - Returns { status, uptime, memory, lastScrape }
- `getMetrics()` - Returns { totalShows, dbSize, cacheHitRate }
- `recordScrapeMetrics(duration, showsAdded, errors)` - Tracks scraper performance

**Endpoints Used**: `/health`, `/metrics`

---

## SchedulerService (services/SchedulerService.js)

**Purpose**: Cron job orchestration for scheduled tasks

**Schedule Config**:
```javascript
// Scrape lineup every 5 minutes
cron.schedule('*/5 * * * *', async () => {
  await LineupService.refreshLineup();
});
```

**Jobs**:
- Lineup refresh (every 5 min)
- Cache invalidation (every hour)
- Analytics aggregation (daily at 2 AM)

**Pattern**: Uses forked child processes for CPU-intensive tasks (scraping)

---

## ValidationService (services/ValidationService.js)

**Purpose**: Joi schema definitions and validation helpers

**Key Schemas**:
```javascript
const lineupQuerySchema = Joi.object({
  date: Joi.date().optional(),
  location: Joi.string().valid('macdougal', 'village', 'fbpc').optional(),
  dataSource: Joi.string().valid('confirmed', 'available', 'all').optional()
}).unknown(false);
```

**Methods**:
- `validateLineupQuery(params)` - Returns { error, value } or { value }
- `validateAdminRequest(body)` - Admin endpoint validation

**Pattern**: Always `stripUnknown: true` to prevent unexpected properties

---

## WebSocketService (services/WebSocketService.js)

**Purpose**: Broadcasts real-time updates to connected clients

**Key Methods**:
- `broadcast(data)` - Sends JSON to all connected clients
- `getClientCount()` - Returns active connections

**Events Broadcasted**:
- `lineup:updated` - New lineup data available
- `show:added` - Individual show added
- `error:occurred` - Scraper failure notification

**Integration**: Called by `refresh-lineup.js` after successful scrape

---

## Testing

**Test Location**: `tests/services/` directory

| Test File | Coverage |
|-----------|----------|
| `LineupService.test.js` | Cache invalidation, filtering logic |
| `DatabaseService.test.js` | Bulk insert transactions |
| `CacheService.test.js` | TTL expiration, persistence |
| `ValidationService.test.js` | Joi schema validation |

**Pattern**: Mock `logger` and `db` dependencies

---

## When Adding New Services

1. Create `services/NewService.js` with factory export pattern
2. Add logger child: `logger.child('NewService')`
3. Define methods with async/await for I/O operations
4. Throw descriptive errors with context
5. Add Jest tests in `tests/services/NewService.test.js`
6. Import and initialize in `server.js` if needed globally

**Avoid**: Adding services for simple utility functions → use `utils/` instead
