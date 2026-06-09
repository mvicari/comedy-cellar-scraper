# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm install          # Install dependencies
npm start            # Start Express server (localhost:3000)
npm run dev          # Auto-restart on changes (nodemon)

npm test             # Run Jest tests
npm test -- tests/scraper.parsing.test.js          # Single test file
npm test -- --testNamePattern="description"        # Single test by name
npm run lint         # ESLint (npm run lint:fix to auto-fix)

node comprehensive-scraper.js 30    # Run scraper standalone for N days, prints JSON
node scripts/build-lineup.js        # Regenerate public/lineup.json (DAYS_AHEAD env var)
node scripts/audit-css.js           # Report CSS rules whose selectors match nothing (--write to remove)
```

`scripts/og-banner.html` is the source for `public/og-image.png` (re-render at 1200x630 via headless Chrome `--screenshot` if it changes).

Tests live in `tests/` (`*.test.js` / `*.spec.js`). There is no frontend build step — `public/` is served as-is.

## Architecture

A Comedy Cellar lineup viewer: Express backend scrapes comedycellar.com and serves a vanilla-JS PWA frontend.

**Data flow (the part worth internalizing):**
1. `comprehensive-scraper.js` fetches each date via the Cellar's reservations API (`lib/ComedyCellarAPIClient.js`), falling back to and enriching with HTML scraping (`scraper/parsing.js` via Cheerio). Bounded concurrency with adaptive delay/backoff; stops after 21 consecutive empty days (`config.scraping.maxEmptyDays`). Default horizon: 90 days (`LineupService` fallback — `config/default.js` defines no `daysAhead`).
2. `services/LineupService.js` is the facade: holds all shows **in memory**, persists state to `data/lineup-cache.json`, and mirrors a simplified `public/lineup.json` for static-hosting fallback on every save.
3. `services/SchedulerService.js` re-scrapes on cron (`CRON_DATA_REFRESH`, default every 5 min) and on server startup.
4. `routes/api.js` serves `GET /api/lineup` (date/location filters, optional pagination, ETag caching), `/api/locations`, `/api/stats`, `POST /api/refresh`.
5. Frontend (`public/script.js`) fetches `/api/lineup` once (falls back to `lineup.json`), then does ALL filtering/sorting/rendering client-side.

**Important: SQLite/Drizzle is NOT in the lineup data path.** `db/schema.js`, migrations, and `services/DatabaseService.js` exist, but only the admin stats endpoint touches them. Lineup persistence is the JSON files above. There is no WebSocket layer — updates reach users via re-fetch only.

**Web Push** (`services/PushService.js`, `routes/push.js`): after each refresh, the new show list is diffed against the previous one and subscribers whose favorited comedians were newly added to an upcoming lineup get a notification. Disabled unless `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY` env vars are set. Subscriptions persist to `data/push-subscriptions.json` (gitignored). Route-mount order matters in `server.js`: the admin router applies auth middleware to everything that reaches it, so push routes must be mounted before it.

**Domain fact that explains the data shape:** the Comedy Cellar publishes regular-show lineups only ~2 days ahead (weekends often later), so most shows in the 90-day window legitimately have zero comedians ("lineup TBA") until close to the date. The few far-future shows with lineups are recurring titled specials the reservations API knows early. This is why the frontend defaults to "Has lineup" and collapses TBA rows — it is not a scraper bug.

**The merge logic is the trickiest code.** `comprehensive-scraper.js#attachHtmlDetails` matches API shows to HTML shows by timestamp → reservation URL → fuzzy venue+time (±5 min), then merges comedians/bios/locations field-by-field. Venue identity is messy throughout: the same venue appears as `venue`, `location`, `cityCode`, `roomId`, normalized via `venueKey()` (lowercase, strip non-letters) and the alias map in `constants/venues.js` (duplicated inline in `public/script.js`).

**Frontend** (`public/`, no framework, no build):
- `script.js` — one large DOMContentLoaded block: fetch, client-side filters (date/weekend/location/lineup-status/search/favorites), URL query-param sync, paginated render with infinite scroll and per-date "lineup TBA" collapse, calendar popup, comedian bio tooltips, ICS export, dark mode, pull-to-refresh, localStorage favorites with push-notification opt-in (header bell + banner/manager toggles synced via `updatePushUI()`; user feedback via `showToast()`).
- **render() pagination is subtle:** the list renders in 20-item pages and only *appends* when the render is exactly the next page of an unchanged item list. Anything that shifts item positions (TBA expand/collapse, favorite toggles) must set `paginationState.structuralDirty = true` so render() repaints all rendered pages — otherwise the re-appended window duplicates earlier shows.
- `AutoComplete.js` — search suggestions: plain substring match over comedian names, venues, and special-show titles (no fuzzy lib).
- `style.css` — ~4,200 lines after the June 2026 dead-rule sweep; design tokens live in the single `:root` block at the top (light) plus the `body.dark-mode` block. Both themes share the purple accent family. Run `scripts/audit-css.js` after removing frontend features to catch newly dead rules.
- `sw.js` — service worker: static cache + network-first for app assets; bump `CACHE_NAME`/`BUILD_VERSION` when changing caching behavior. The network-first rules match **exact pathnames** (`/style.css`, `/script.js`, `/AutoComplete.js`) — renaming a frontend file without updating sw.js silently demotes it to cache-first (this happened with the styles.css → style.css rename).

**Cache-busting gotcha:** `public/index.html` references `style.css?v=X` / `script.js?v=X`. On DigitalOcean these query strings are served as-committed and static assets get 1-year immutable cache headers (`server.js`), so **bump the `?v=` when editing CSS/JS**. The Pages workflow injects the commit SHA automatically, but DO does not.

## Deployment

Two deployments from `main`:
- **DigitalOcean App Platform** (primary, https://ccscraper.littlebrain.one behind Cloudflare): auto-deploys on push; 512MB Basic tier, so be memory-conscious. `/health` is the DO health check.
- **GitHub Pages** (static fallback): `.github/workflows/deploy-optimized.yml` runs tests + lint, rebuilds `lineup.json` (365 days) every 2 hours, deploys `public/` only when data changed. The same workflow health-checks the DO app after pushes.

## Configuration

`.env` (see `dotenv_example`) overrides `config/default.js`. Key vars: `PORT`, `NODE_ENV`, `CRON_DATA_REFRESH`, `LOG_LEVEL`, `RATE_LIMIT_*`, `CORS_ALLOWED_ORIGINS`, `ADMIN_API_KEY` (required for `/admin` and admin endpoints; access denied if unset), `SCRAPE_ENRICH_RES_ALMOST` (extra per-show request for "almost sold out", off by default), `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY`/`VAPID_SUBJECT` (Web Push; generate with `npx web-push generate-vapid-keys`).

## Conventions

- ESLint standard config: 4-space indent, semicolons, max line 120. Unused vars allowed with `_` prefix.
- Backend is CommonJS `.js` throughout (no TypeScript).
- Per-directory `AGENTS.md` files exist (`db/`, `routes/`, `scraper/`, `services/`, `public/`); the worst staleness was corrected in June 2026, but they drift — trust the code over them.
