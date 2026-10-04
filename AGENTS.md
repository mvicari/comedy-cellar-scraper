# AGENTS.md

Guidance for agentic coding tools working in this repository.

**Project**: Comedy Cellar lineup viewer — Express backend scrapes/normalizes data, SQLite (Drizzle ORM) persists shows, Vanilla JS PWA frontend renders lineup.

**Key Principle**: Keep changes small and targeted; avoid unrelated refactors.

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
npm test -- tests/scraper.parsing.test.js    # Single file
npm test -- --testNamePattern="dedupe"  # Single test by name
```

### Database (Drizzle / SQLite)
```bash
npm run db:generate   # Generate migrations from schema changes
npm run db:migrate    # Apply pending migrations
npm run db:push:sqlite # Push schema without migrations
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
├── config/                      # Configuration values
├── db/                          # Drizzle ORM schema, migrations, config
├── services/                    # Business logic layer (7 files)
├── routes/                       # API endpoints (4 files)
├── scraper/                      # HTML parsing utilities (7 files)
└── public/                       # Frontend PWA (no build step)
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
    → ComedyCellarAPIClient.getShowsForDate() [for each date]
    → Fallback to HTML scraping if API fails
    → Dedupe, filter past shows, sort
    → Save to disk (lineup-cache.json + public/lineup.json)
```

### Key Components

**LineupService** (services/LineupService.js, 409 lines)
Main data facade: data acquisition, cache management, filtering by date/location, pricing data tracking.

**ComprehensiveComedyCellarScraper** (comprehensive-scraper.js, 422 lines)
Multi-strategy scraper: API first, HTML fallback, merges API data with scraped details, adaptive abort (21 consecutive days with no shows).

**ComedyCellarAPIClient** (lib/ComedyCellarAPIClient.js, 600+ lines)
Session cookie management, inline circuit breaker, adaptive rate limiting, fallback optimization.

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
pragma cache_size = -32768;        // 32MB production cache ceiling
pragma foreign_keys = ON;
pragma mmap_size = 67108864;       // 64MB production memory-mapped I/O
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
- `script.js` - Main logic: fetch, filter, render shows (1,477 lines)
- `AutoComplete.js` - Fuse.js fuzzy search suggestions (573 lines)
- `styles/markdown.css` - The only stylesheet (self-contained Markdown-document theme)
- `sw.js` - Service Worker (network-first for API, cache-first for static) (404 lines)

### Patterns
- No bundler - keep browser-compatible ES6
- LocalStorage: favorites, theme preference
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
- Enforced broad baseline: 50% (branches, functions, lines, statements)
- Incremental target: 70%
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

1. **`lib/utils/CircuitBreaker.js`** - Never instantiated, API client uses inline object
2. **`lib/utils/RateLimiter.js`** - Never used, inline implementation in API client
3. **`services/ComedyCellarAPIClient.js`** - Just a re-export for backwards compatibility

### Partially Used Features

1. **`venues` table** - Schema defined but never populated with actual data, scraper uses plain object
2. **`settings` table** - Only used by CircuitBreaker (which is unused)
3. **`scraper/bio.js`** - Imported in parsing.js but comedian bios not stored/displayed

### Duplicate Patterns

1. **Logger fallback** - Multiple scraper modules have try/catch around logger require
2. **Venue code mapping** - Duplicated in `scraper/parsing.js` and `public/AutoComplete.js`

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
- [ ] ADMIN_API_KEY should be in secrets manager

---

## Deployment Notes

### GitHub Pages
- Static fallback via `public/lineup.json`
- Generate with: `scripts/build-lineup.js`

### Docker
- Multi-stage Node.js 22 slim image
- Runs as non-root user
- Volume mount for `/app/data`

### Production (DigitalOcean Droplet)
- Docker Compose + Caddy, deployed by hand — see `deploy/README.md`
- Pushing to `main` does not deploy; GitHub Pages is only the static fallback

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
