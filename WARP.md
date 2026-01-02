# WARP.md

This file provides guidance to WARP (warp.dev) when working with code in this repository.

## Common Commands

### Install dependencies
- `npm install`

### Run the backend (Express + scraper + WebSocket)
- `npm start` – starts `server.js` on port 3000 (uses `.env` and `config/default.js`)

### Run the React frontend (Vite)
- `npm run dev:frontend` – Vite dev server on port 5173, proxied to `http://localhost:3000` for `/api` and WebSocket
- `npm run dev` – nodemon backend only (no frontend)
- `npm run dev:full` – runs backend (`npm run dev`) and frontend (`npm run dev:frontend`) together via `concurrently`

### Build frontend assets
- `npm run build:frontend` – TypeScript compile + Vite build to `dist/`
- `npm run preview` – preview the built frontend on port 4173

### Tests
- `npm test` – run Jest test suite (Node test env, tests in `tests/**/*.test.js`)
- `npm run test:watch` – watch mode
- `npm run test:coverage` – coverage (targets primarily `lib/**` and `utils/**`)

To focus on a single test file, run Jest directly, e.g.
- `npx jest tests/scraper.parsing.test.js`

### Linting and type checking
- `npm run lint` – run ESLint with the Standard config (see `.eslintrc.js` for rules)
- `npm run lint:fix` – auto-fix
- `npm run type-check` – TypeScript `tsc --noEmit` over the frontend and config TS

### Database / Drizzle (SQLite)
- `npm run db:generate` – generate Drizzle migrations from `db/schema.js`
- `npm run db:migrate` – apply migrations (SQLite, default DB at `./data/comedy-cellar.db` unless `DATABASE_URL` is set)
- `npm run db:studio` – open Drizzle Studio
- `npm run db:push` – push schema to SQLite
- `npm run db:check` – check migrations

### Static lineup JSON / GitHub Pages
- `node scripts/build-lineup.js` – generate `public/lineup.json` from the scraper (used as static fallback / for Pages). CI runs this in `.github/workflows/deploy-pages.yml` and `.github/workflows/update-lineup.yml`.

### Docker
- `npm run docker:build` – build image `comedy-cellar-scraper`
- `npm run docker:run` – run container exposing `3000:3000`

## High-Level Architecture

This project has three main layers:

1. **Scraping + persistence (Node/Express backend)**
2. **API and real-time layer (REST + WebSocket)**
3. **UI frontends**
   - Minimal static UI in `public/` (no build step)
   - Enhanced React/Vite UI in `src/` built to `dist/`

### 1. Scraping and data pipeline

- **Scraper**
  - `comprehensive-scraper.js` (not opened above but referenced from `server.js`) is the canonical scraper entry. It is responsible for pulling upcoming shows from Comedy Cellar’s web/API sources.
  - `scraper/` contains lower-level parsing helpers:
    - `scraper/time.js`, `scraper/text.js`, `scraper/parsing.js`, `scraper/reservation.js`, `scraper/bio.js`, `scraper/dedupe.js` encapsulate date/time normalization, text cleanup, deduplication, and reservation/bio extraction.

- **External API integration**
  - `lib/ComedyCellarAPIClient.js` (re-exported by `services/ComedyCellarAPIClient.js`) wraps the official Comedy Cellar API. It exposes methods like `getShowsForDate` plus internal rate limiting, circuit breaker, and fallback logic.
  - `server.js` uses `ComedyCellarAPIClient` in `fetchAPIDataForAllDates` to enrich scraped web data for all unique dates with shows.

- **Database (SQLite + Drizzle ORM)**
  - `db/schema.js` defines the relational model:
    - `shows` – core show records (date/time, venue, location, pricing, special show flags, data source, etc.)
    - `comedians` – comedians with popularity, last seen, social links, etc.
    - `showComedians` – many-to-many join between shows and comedians, plus order/headliner metadata.
    - `venues` – normalized venue metadata (capacity, address, isActive flag, etc.).
    - `analytics` – structured user event log (session, event type, payload, timestamp).
    - `cache` – generic key/value cache with compressed payloads, expiry timestamps, and metadata.
    - `settings` – application settings and feature flags, including a `isPublic` boolean for frontend-readable config.
  - `db/config.js` (referenced from `server.js` and `services/DatabaseService.js`) owns DB initialization and helper utilities (e.g. `initializeDatabase`, `dbUtils.getInfo`).
  - `services/DatabaseService.js` is the main abstraction over Drizzle. It:
    - Persists/queries shows, comedians, venues, analytics, cache, and settings.
    - Generates stable show IDs (`generateShowId`) based on date/time/venue.
    - Implements higher-level getters like `getShows`, `getShowWithComedians`, and `getStats` for dashboard/health checks.

- **Caching**
  - `services/CacheService.js` is a two-level cache:
    - In-memory `Map` with TTL for hot data.
    - Persistent cache via the `cache` table using `DatabaseService.setCache/getCache/clearExpiredCache`.
  - It has helpers to construct consistent keys (`generateLineupKey`, `generateVenuesKey`, `generateComediansKey`) and a `warmUp` method to pre-load frequently accessed data (e.g. venues) at startup.

### 2. API and real-time layer

Most new backend behavior should be wired through `server.js`, which is the real HTTP+WS entrypoint; `routes/api.js` is a legacy router that uses an in-memory scraper instance and is not on the main code path.

- **HTTP server and middleware** (`server.js`)
  - Loads env via `dotenv` and central configuration from `config/default.js`.
  - Security and HTTP concerns:
    - `helmet` with a tightened Content-Security-Policy (self-only with explicit script/style/img/font allowances).
    - `compression` for gzip responses.
    - `cors` enabled.
    - Custom `Permissions-Policy` shim to avoid upstream injection issues.
    - Static assets from `public/` with custom cache headers for `sw.js` (no-store) and `index.html` (no-store) to ensure the SW and HTML are always fresh.
  - Request/monitoring middlewares:
    - Per-request debug log via `utils/logger`.
    - `monitoringService.middleware()` wraps responses to track latency, error rates, and other metrics.

- **Lineup caching and enrichment**
  - `lineupCache` in `server.js` holds the current merged lineup plus pricing diagnostics in memory.
  - Core flow (used by `/api/lineup`, cron, and initial boot):
    1. Scrape web data for the next `config.scraping.daysAhead` days via `scrapeLineupData()`.
    2. Optionally (if `API_ENRICH` env flag is not `false`), request API data for each unique show date via `fetchAPIDataForAllDates()`.
    3. Call `detectPricingInconsistencies(apiData, webData)` to compare pricing fields per show and track mismatches.
    4. Merge data with `mergeAPIDataWithWebData(apiData, webData)`, giving API data priority for pricing and availability fields.
    5. Store pricing telemetry in `lineupCache.pricingData` and track per-source contributions via `trackPricingData`.
    6. Broadcast the merged payload over WebSocket (`broadcastToClients('lineup_update', finalData)`).

- **REST API surface** (all implemented in `server.js`)
  - `GET /api/lineup`
    - Optional query params: `date`, `location`.
    - If cache is stale (`cacheAge > lineupCache.cacheTimeSeconds`), re-runs the fetch/merge pipeline.
    - Filters out “empty” time slots (no comedians, no special-show title, no meaningful note).
    - Filters by date (on `displayDate` when present) and flexible location (venue, location substring, city, or `cityCode`).
    - Responds with `{ shows, locations, lastUpdated, totalShows }`.
  - `GET /api/locations` – returns the hardcoded NYC-only location map used in both backend and frontend.
  - `GET /api/stats` – exposes `ComedyCellarAPIClient` rate-limit and circuit-breaker state, plus cache summary and pricing stats.
  - `GET /api/db-stats` – aggregates counts and low-level DB info via `DatabaseService.getStats` and `dbUtils.getInfo`.
  - `GET /api/pricing-diagnostics` – detailed pricing telemetry (age, stale flag, per-source counts, recent inconsistencies).
  - `POST /api/refresh-cache` – forces a scrape + API enrichment, clears stale pricing data, updates the lineup cache, and broadcasts.
  - `POST /api/analytics` & `GET /api/analytics` – append/query analytics events via `lib/AnalyticsStore` with filters (session, event type, time window).
  - `GET /api/health` – composite health check from `MonitoringService.getHealthCheck()` with HTTP status mapped to `healthy/degraded/unhealthy`.
  - `GET /api/metrics` – raw metrics snapshot from `MonitoringService.getMetrics()`.
  - `GET /api/performance` – higher-level performance stats (`getPerformanceStats`).
  - `GET /api/cache-stats` – state of in-memory and DB cache from `CacheService.getStats()`.
  - `POST /api/clear-cache` – clear expired cache in both layers.
  - HTML entrypoints: `GET /` serves `public/index.html`, `GET /admin` serves `public/admin.html`.

- **Monitoring and health**
  - `services/MonitoringService.js` owns:
    - Process metrics (uptime, memory, CPU usage) and request-level metrics (counts, error rate, latency).
    - Slow query tracking for both HTTP and DB operations.
    - A simple alerting model (e.g., high memory usage, elevated error rate, slow responses) with in-memory alert history.
    - `getHealthCheck()`, `getMetrics()`, and `getPerformanceStats()` used by the `/api/health`, `/api/metrics`, and `/api/performance` endpoints.

- **Scheduler (legacy/optional)**
  - `services/SchedulerService.js` is a cron-based abstraction designed to:
    - Periodically refresh data, broadcast WS updates, clean caches/logs, and run health checks based on `config.cron` entries.
    - Provide a structured API (`start`, `stop`, `triggerManualRefresh`, `getStats`).
  - The main `server.js` currently wires its own `node-cron` schedule directly instead of going through `SchedulerService`; treat this service as optional/experimental and avoid duplicating scheduling concerns.

- **WebSocket server**
  - `server.js` creates a `ws` `WebSocket.Server` attached to the HTTP server.
  - New connections are added to `connectedClients` and tracked via `MonitoringService.trackWebSocketConnections`.
  - Message protocol (backend side):
    - Incoming messages are JSON objects with a `type` field (e.g., `ping`, `subscribe`, `unsubscribe`, `request_lineup`).
    - `ping` → respond with `{ type: 'pong' }`.
    - `request_lineup` → send `{ type: 'lineup_update', payload: lineupCache.data }` if available.
    - `subscribe` / `unsubscribe` are stubs; actual subscription routing is handled at the client store level for now.
  - Broadcast path: `broadcastToClients(type, payload)` sends `{ type, payload }` to all open clients; used for lineup updates after refresh.

### 3. UI frontends

#### Minimal static UI (`public/` + `dist/`)

- `public/index.html`, `public/styles.css`, `public/js/app-minimal.js` implement a low-dependency, mobile-first lineup viewer.
- The minimal app selects an endpoint at runtime:
  - When served behind the backend: `GET /api/lineup`.
  - When deployed as static (e.g., GitHub Pages): `GET ./lineup.json` generated by `scripts/build-lineup.js`.
- `public/sw.js` ensures PWA behavior (offline cache, installability) and is intentionally uncacheable by the server.
- `public/index_full.html` and `public/script-enhanced.js` (plus `public/js/utils/*.js`) support an enhanced, more interactive view, but the core UX is intentionally kept in `app-minimal.js`.

The `dist/` directory is the built React app output. `dist/js/*` and `dist/assets/*` mirror the shapes of the minimal utilities (e.g., models/Show.js, utils/AutoComplete.js) but come from the Vite + React code path.

#### React/Vite UI (`src/`)

This is an enhanced SPA layer that consumes the same `/api/lineup` API and WebSocket stream as the minimal UI.

- Entry and routing
  - `src/main.tsx` (not opened above) boots the React app with React Router and Redux Provider.
  - `src/App.tsx` wires the top-level layout:
    - `<Header />` – navigation and global controls.
    - `<Routes>` → `LineupPage` on `/` or `/lineup`.
    - `<NotificationCenter />` – global toast/alert surface.
    - All wrapped in `<ErrorBoundary>`.

- Lineup flow
  - `src/pages/LineupPage.tsx` is the main page; its responsibilities:
    - Read filter state from the Redux `filters` slice.
    - Fetch lineup data with `useLineup`, which internally uses React Query keyed by params `{ date, location }`.
    - Derive `filteredShows` based on the text search query over multiple show fields (venue, location, city, title/description, notes, comedian names).
    - Group shows by `displayDate` (falling back to `date`) and render them in chronological order per day.
    - Show error, empty-state, and “last updated” UI, with a “Clear Filters” action when applicable.

- Data hooks and WebSocket integration
  - `src/hooks/useLineup.ts` couples React Query with the WebSocket connection:
    - Computes WS URL from `window.location.origin` by swapping `http`→`ws`.
    - Uses `useEnhancedWebSocket` to get `subscribe`, `unsubscribe`, `send`, and `isConnected`.
    - Subscribes to `lineup_update` WS events and updates the React Query cache with the new `LineupResponse` payload.
    - Dispatches `setLastRefreshTime` in the `ui` slice when a new update arrives.
    - Also issues an initial `'request_lineup'` message once connected.

- Store and global UI state
  - `src/store/index.ts` defines the Redux store and typed hooks.
  - `src/store/slices/filtersSlice.ts` manages search and filter preferences (search text, date/location/time, sold-out toggles, sort order).
  - `src/store/slices/uiSlice.ts` manages layout and meta UI state (filters expansion, theme, view mode, notifications, last refresh time, loading/error flags).
  - `src/store/slices/websocketSlice.ts` captures WebSocket connectivity state and instrumentation (status, reconnect attempts, last activity, subscriptions, etc.). This slice should be kept in sync with `useEnhancedWebSocket` whenever new WS message types are introduced.

- Components
  - `src/components/Filters.tsx` ties the Redux filter actions to the input controls and provides available dates/locations from the current lineup payload.
  - `src/components/ShowCard.tsx` is the main per-show UI component, responsible for badges (sold out, special show, etc.), pricing, and layout.
  - `src/components/LoadingSkeleton.tsx`, `ErrorBoundary.tsx`, `ErrorMessage.tsx`, and `NotificationCenter.tsx` standardize the loading/errors/notifications story.

- API client and types
  - `src/services/api.ts` (not shown above) should be treated as the single TypeScript-friendly wrapper for `/api/lineup` and related endpoints; it returns `LineupResponse` and uses `LineupQueryParams` from `src/types/show.ts`.
  - `src/types/show.ts` defines the TS shape of shows and lineup responses, staying aligned with `db/schema.js` and the JSON API shape documented in `README.md`.

## CI / GitHub Pages behavior

There are three key workflows in `.github/workflows`:

- `deploy-pages.yml`
  - Builds `public/` artifacts and deploys them to GitHub Pages on pushes to `main` and on a 2-hour cron.
  - Before upload, injects an asset version (`?v=<GITHUB_SHA>`) into `public/index.html`/`index_full.html` for `styles.css`, `js/app-minimal.js`, and `manifest.json` to bust caches.
  - For scheduled runs, it first compares the freshly built `public/lineup.json` to the currently live `lineup.json` and skips deployment when there is no change.

- `update-lineup.yml`
  - Every 6 hours (plus on push and manual triggers) it runs `npm ci`, `npm test`, then `node scripts/build-lineup.js` with `DAYS_AHEAD=75`.
  - Uploads the `public` directory as the GitHub Pages artifact when `public/lineup.json` exists.

- `static.yml`
  - Basic workflow to deploy the repo contents as static content to Pages. Treat this as a simpler alternative/legacy path compared to the more specialized `deploy-pages.yml` + `update-lineup.yml` pairing.

## How to approach changes

- For **data shape or pricing changes**, update in this order:
  1. Scraper and `lib/ComedyCellarAPIClient` (source of truth).
  2. `db/schema.js` and any affected `DatabaseService` methods.
  3. API response from `server.js` (especially `/api/lineup` and diagnostics endpoints).
  4. Frontend types in `src/types/show.ts`, followed by React components and tests.

- For **new real-time features**, extend the WebSocket protocol in `server.js` and mirror it in `useEnhancedWebSocket` + `websocketSlice`. Ensure the HTTP API remains the canonical source for SSR or non-WS clients.

- For **performance issues**, check:
  - `MonitoringService` endpoints (`/api/metrics`, `/api/performance`, `/api/health`).
  - Database performance via `DatabaseService` and Drizzle queries before adding new in-memory structures.

This summary is intended to give future Warp agents enough context to navigate backend scraping, persistence, real-time updates, and the dual frontend story without re-deriving the architecture from individual files.