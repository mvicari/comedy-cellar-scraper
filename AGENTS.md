# AGENTS.md

Guidance for agentic coding tools working in this repository.

This project is a **Comedy Cellar lineup viewer**:
- Express backend scrapes/normalizes lineup data and serves a JSON API
- SQLite (Drizzle ORM) persists shows/venues/comedians and derived data
- Vanilla JS PWA frontend in `public/` renders the lineup (no build step)

Keep changes small and targeted; avoid unrelated refactors.

---

## Quick Commands

### Install / Run
```bash
npm install          # Install dependencies
npm start            # Start server (http://localhost:3000)
npm run dev          # Dev server with auto-restart (nodemon)
```

### Lint
```bash
npm run lint         # Lint all files
npm run lint:fix     # Autofix issues
```

### Tests (Jest)
```bash
npm test             # Run all tests
npm run test:watch   # Watch mode
npm run test:coverage # Coverage report
```

#### Run a single test file
```bash
npm test -- tests/scraper.parsing.test.js
npm test -- tests/services/DatabaseService.test.js
npm test -- test/Show.test.js  # Legacy folder
```

#### Run a single test by name
```bash
npm test -- --testNamePattern="dedupe"
```

### Database (Drizzle / SQLite)
```bash
npm run db:generate   # Generate migrations from schema changes
npm run db:migrate    # Apply pending migrations
npm run db:push:sqlite # Push schema without migrations
npm run db:check      # Check schema vs DB
npm run db:studio     # Open Drizzle Studio UI
```

### Docker
```bash
npm run docker:build  # Build image
npm run docker:run    # Run container on port 3000
```

---

## Architecture Overview

### Directory Structure

```
comedy-cellar-scraper/
├── server.js                    # Express entry point (238 lines)
├── comprehensive-scraper.js     # Web scraper (422 lines)
├── package.json                 # Dependencies & scripts
│
├── config/
│   ├── default.js               # Configuration values
│   └── index.js                 # Config loader
│
├── db/
│   ├── schema.js                # Drizzle ORM schema (7 tables)
│   ├── config.js                # SQLite/Drizzle setup
│   └── migrations/              # SQL migration files
│
├── services/                    # Business logic layer
│   ├── LineupService.js         # Main data facade (409 lines)
│   ├── DatabaseService.js       # ORM queries (548 lines)
│   ├── CacheService.js          # Memory + DB cache (333 lines)
│   ├── MonitoringService.js     # Health checks/metrics (417 lines)
│   ├── SchedulerService.js      # Cron jobs (278 lines)
│   ├── ValidationService.js     # Joi schemas (329 lines)
│   └── WebSocketService.js      # Real-time updates (110 lines)
│
├── routes/                      # API endpoints
│   ├── api.js                   # /lineup, /locations, /stats (197 lines)
│   ├── admin.js                 # Admin endpoints (164 lines)
│   ├── monitoring.js            # /health, /metrics (57 lines)
│   └── analytics.js             # Analytics endpoints (60 lines)
│
├── scraper/                     # HTML parsing utilities
│   ├── parsing.js               # Show extraction (343 lines)
│   ├── time.js                  # Time formatting (127 lines)
│   ├── bio.js                   # Comedian bio extraction (223 lines)
│   ├── dedupe.js                # Duplicate removal (28 lines)
│   ├── reservation.js           # Reservation enrichment (52 lines)
│   └── text.js                  # Text processing (100 lines)
│
├── websocket/
│   └── WebSocketServer.js       # WebSocket server (312 lines)
│
├── utils/
│   └── logger.js                # Winston logger (55 lines)
│
├── lib/                         # Shared libraries
│   ├── ComedyCellarAPIClient.js # API client (600+ lines)
│   ├── AnalyticsStore.js        # File-based analytics
│   └── utils/
│       ├── CircuitBreaker.js    # [UNUSED] Circuit breaker class
│       └── RateLimiter.js       # [UNUSED] Rate limiter class
│
├── middleware/
│   └── security.js              # Security headers
│
├── public/                      # Frontend PWA (no build step)
│   ├── index.html               # SPA structure
│   ├── script.js                # Main app logic (1477 lines)
│   ├── AutoComplete.js          # Fuzzy search (573 lines)
│   ├── style.css                # Styles (2495 lines)
│   ├── sw.js                    # Service Worker (404 lines)
│   ├── manifest.json            # PWA manifest
│   ├── lineup.json              # Static fallback for GitHub Pages
│   └── celebrity-pseudonyms.json # Comedian aliases
│
├── scripts/
│   ├── build-lineup.js          # Generate static lineup.json
│   └── refresh-lineup.js        # Manual refresh script
│
├── test/                        # Legacy tests
│   └── Show.test.js
│
├── tests/                       # Main test directory
│   ├── scraper.*.test.js        # Scraper tests
│   ├── lateShowsFilter.test.js
│   ├── ComedyCellarAPIClient.test.js
│   └── services/                # Service tests
│
└── data/
    ├── comedy-cellar.db         # SQLite database
    ├── lineup-cache.json        # Persisted state
    └── analytics/               # Analytics JSON files
```

### Data Flow

**Request Lifecycle:**
```
Browser → GET /api/lineup → server.js (rate limit, CORS)
    → routes/api.js (validate params)
    → LineupService.getLineup()
    → CacheService (memory → DB → fallback)
    → Return { shows, totalShows, lastUpdated }
```

**Scraping Cycle:**
```
SchedulerService (cron every 5 min)
    → Fork refresh-lineup.js (isolated process)
    → ComprehensiveComedyCellarScraper.scrapeAllUpcomingShows()
    → ComedyCellarAPIClient.getShowsForDate() [for each date]
    → Fallback to HTML scraping if API fails
    → Dedupe, filter past shows, sort
    → Save to disk (lineup-cache.json)
    → WebSocketService broadcasts update
    → Connected clients re-fetch
```

### Key Components

#### LineupService (services/LineupService.js)
The main data facade that orchestrates:
- Data acquisition from scraper
- Cache management (memory + file persistence)
- Filtering by date/location
- Pricing data tracking and inconsistency detection

#### ComprehensiveComedyCellarScraper (comprehensive-scraper.js)
Multi-strategy scraper:
1. Attempts Comedy Cellar API first
2. Falls back to HTML scraping
3. Merges API data with scraped details (comedians, descriptions)
4. Uses adaptive abort (stops after 21 consecutive days with no shows)

#### ComedyCellarAPIClient (lib/ComedyCellarAPIClient.js)
API client with:
- Session cookie management
- Inline circuit breaker (CLOSED/OPEN/HALF_OPEN states)
- Adaptive rate limiting with backoff
- Fallback optimization (tracks success rate per date)

---

## Database Schema (db/schema.js)

### Tables

| Table | Purpose | Key Fields |
|-------|---------|------------|
| `shows` | Comedy show info | date, time, venue, comedians, pricing, reservationUrl |
| `comedians` | Comedian profiles | name (unique), bio, website, popularity |
| `showComedians` | M2M lineup | showId, comedianId, order, isHeadliner |
| `venues` | Venue info | key, name, address, capacity [partially used] |
| `analytics` | User events | sessionId, event, data, timestamp |
| `cache` | API cache | key, data (compressed), expiresAt |
| `settings` | App config | key, value, type [minimally used] |

### SQLite Optimizations (db/config.js)
```javascript
pragma journal_mode = WAL;        // Write-Ahead Logging
pragma synchronous = NORMAL;       // Less fsync
pragma cache_size = 10000;         // ~40MB cache
pragma foreign_keys = ON;
pragma mmap_size = 268435456;      // 256MB memory-mapped I/O
```

---

## Code Style & Conventions

### Language
- **JavaScript** using **CommonJS** (`require`/`module.exports`)
- No TypeScript unless explicitly requested

### ESLint Rules (.eslintrc.js)
- 4-space indentation, semicolons required
- Max line length: 120 (warn for strings/comments)
- Unused vars allowed with `_` prefix
- Console allowed (prefer structured logging)

### Import Order
1. Node built-ins (`fs`, `path`, `crypto`)
2. Third-party (`express`, `joi`, `cheerio`)
3. Local modules (`./services/`, `../utils/`)

### Naming
- Functions/variables: `camelCase`
- Classes/services: `PascalCase`
- Constants: `UPPER_SNAKE_CASE`
- Route files: `routes/lowercase.js`

### Logging
```javascript
const logger = require('../utils/logger').child('ModuleName');
logger.info('Message', { context: value });
```

### Error Handling
- Express routes: `try/catch` with JSON responses
- Client errors: 400 with `{ error, message, details }`
- Server errors: 500 with stable message (stack in dev only)

### Validation
- Use `ValidationService` for all request params
- Joi schemas defined in `defineSchemas()`
- Always `stripUnknown: true` for payloads

---

## Frontend (public/)

### Key Files
- `script.js` - Main logic: fetch, filter, render shows
- `AutoComplete.js` - Fuse.js fuzzy search suggestions
- `style.css` - Responsive styles (be careful, large file)
- `sw.js` - Service Worker (network-first for API, cache-first for static)

### Patterns
- No bundler - keep browser-compatible ES6
- LocalStorage: favorites, theme preference
- WebSocket: listens for lineup updates
- Fallback: `lineup.json` when API unavailable

### Accessibility
- All interactive elements have `aria-label`
- Focus states for keyboard navigation
- Touch targets minimum 44px

---

## Testing

### Structure
- Main tests: `tests/` directory
- Legacy tests: `test/` directory (not in default testMatch)

### Coverage
- Threshold: 70% (branches, functions, lines, statements)
- Timeout: 10 seconds

### Test Categories
| Pattern | Focus |
|---------|-------|
| `tests/scraper.*.test.js` | HTML parsing, time conversion |
| `tests/services/*.test.js` | Service logic |
| `tests/ComedyCellarAPIClient.test.js` | API client |
| `test/Show.test.js` | Show model |

---

## Known Issues & Technical Debt

### Unused Code (Can Be Removed)

1. **`lib/utils/CircuitBreaker.js`**
   - Full class implementation exists but is never instantiated
   - `ComedyCellarAPIClient` uses inline object instead
   - Safe to delete unless planning to refactor API client

2. **`lib/utils/RateLimiter.js`**
   - Same issue - class exists but never used
   - Inline implementation in API client

3. **`services/ComedyCellarAPIClient.js`**
   - Just a re-export for backwards compatibility:
     ```javascript
     module.exports = require('../lib/ComedyCellarAPIClient');
     ```
   - Can be removed after updating imports

### Partially Used Features

1. **`venues` table** - Schema defined but never populated with actual data
   - Scraper uses plain object for venue codes
   - Either populate or remove from schema

2. **`settings` table** - Only used by CircuitBreaker (which is unused)
   - `getSetting`/`setSetting` methods exist but never called

3. **`scraper/bio.js`** - Imported in parsing.js but comedian bios not stored/displayed

### Files to Add to .gitignore

```gitignore
# AI tool artifacts
.mantic/
.playwright-mcp/

# Temporary files
diff-report.txt
bun.lock

# Editor artifacts
*.log
```

### Duplicate Patterns

1. **Logger fallback pattern** - Multiple scraper modules have:
   ```javascript
   let logger;
   try {
       logger = require('../utils/logger').child('Module');
   } catch (error) {
       logger = { debug: console.log, ... };
   }
   ```
   Could centralize this pattern.

2. **Venue code mapping** - Duplicated in:
   - `scraper/parsing.js`: `getVenueCode()`
   - `public/AutoComplete.js`: `friendlyVenueLabel()`

   Should consolidate to shared constant.

---

## Performance Considerations

### Bottlenecks
1. **Scraping 365 days** - 5-10 seconds with concurrency=3
2. **SQLite** - Single-threaded writes
3. **Frontend search** - Fuse.js index recreated per keystroke

### Potential Optimizations
1. Add compound indexes (date + location)
2. Memoize Fuse.js search index in AutoComplete
3. Increase scraping concurrency (with rate limiting)
4. Add partial indexes for future shows only

---

## Security Checklist

- [x] Helmet security headers configured
- [x] CORS validation on allowed origins
- [x] Rate limiting on API routes (100 req/15 min)
- [x] Admin endpoints require API key
- [x] SQL injection prevented (Drizzle parameterization)
- [x] Input validation via Joi schemas
- [ ] WebSocket rate limiting (not implemented)
- [ ] ADMIN_API_KEY should be in secrets manager

---

## Deployment Notes

### GitHub Pages
- Static fallback via `public/lineup.json`
- Generate with: `scripts/build-lineup.js`

### Docker
- Node.js 20 Alpine base
- Runs as non-root user
- Volume mount for `/app/data`

### Railway/Heroku
- Set `PORT` and `NODE_ENV=production`
- SQLite needs persistent volume

---

## Documentation Files

| File | Purpose |
|------|---------|
| `CLAUDE.md` | Claude Code instructions |
| `AGENTS.md` | This file - agentic tool guidance |
| `README.md` | Project overview |
| `IMPROVEMENTS.md` | Feature improvement notes |
| `DEPLOYMENT_OPTIMIZATION.md` | Deployment guide |
| `ESLINT_9_MIGRATION_PLAN.md` | ESLint upgrade plan |
| `TEST_RESULTS.md` | Test run results |
| `WARP.md` | Warp terminal notes |
