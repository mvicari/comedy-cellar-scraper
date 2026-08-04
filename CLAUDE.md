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
npm run audit:css                   # Report CSS rules whose selectors match nothing (--write to remove)
npm run audit:layout                # Check for horizontal overflow at phone/tablet widths
npm run assets:all                  # Regenerate PWA icons + manifest screenshots (needs Chrome)
```

`scripts/og-banner.html` is the source for `public/og-image.png` (re-render at 1200x630 via headless Chrome `--screenshot` if it changes).

Tests live in `tests/` (`*.test.js` / `*.spec.js`). There is no frontend build step — `public/` is served as-is.

## Architecture

A Comedy Cellar lineup viewer: Express backend scrapes comedycellar.com and serves a vanilla-JS PWA frontend.

**Data flow (the part worth internalizing):**
1. `comprehensive-scraper.js` fetches each date via the Cellar's reservations API (`lib/ComedyCellarAPIClient.js`), falling back to and enriching with HTML scraping (`scraper/parsing.js` via Cheerio). Bounded concurrency with adaptive delay/backoff; stops after 21 consecutive empty days (`config.scraping.maxEmptyDays`), counted **from the first date in the window**. Horizon: `config.scraping.daysAhead`, default 90.
   `scrapeAllUpcomingShows(daysAhead, { startOffset })` scrapes a *window* of the horizon — this is what tiered refresh is built on.
2. `services/LineupService.js` is the facade: holds all shows **in memory**, persists state to `data/lineup-cache.json`, and mirrors a simplified `public/lineup.json` for static-hosting fallback on every save.
3. `services/SchedulerService.js` runs a **tiered** re-scrape on cron, plus a full-horizon scrape on server startup.
4. `routes/api.js` serves `GET /api/lineup` (date/location filters, optional pagination, ETag caching), `/api/locations`, `/api/stats`, and `POST /api/refresh` (**admin-only**, see below).
5. Frontend (`public/script.js`) fetches `/api/lineup` once (falls back to `lineup.json`), then does ALL filtering/sorting/rendering client-side.

**Tiered refresh (the thing that keeps outbound traffic sane).** A single 5-minute
full-horizon scrape meant ~91 requests to comedycellar.com every 5 minutes (~26k/day),
of which ~95% could not have changed — the Cellar publishes lineups only ~2 days ahead.
`config.scraping.tiers` splits the horizon into windows, each on its own cron:

| Tier | Days | Cron (env override) | Why |
|------|------|---------------------|-----|
| near | 0-3 | `*/5 * * * *` (`CRON_DATA_REFRESH`) | lineups publish, seats sell |
| mid | 4-14 | `7,37 * * * *` (`CRON_DATA_REFRESH_MID`) | lineups start appearing |
| far | 15-90 | `23 4,16 * * *` (`CRON_DATA_REFRESH_FAR`) | recurring specials only |

Minute offsets are staggered so the tiers never fire together. Mechanics:
- `LineupService.refreshLineup({ startOffset, daysAhead })` scrapes one window and
  **merges** it into state via `mergeWindowIntoState()`: shows dated inside the window
  are replaced wholesale (so cancellations propagate), shows outside are preserved,
  past shows are dropped. Calling it with no arguments does a full replace.
- Identical in-flight windows are deduped (`pendingRefreshes`); different windows are
  serialized through `refreshChain` so two scrapes never overlap and no tier is dropped.
- **If you add a tier, check the empty-day abort.** It measures from the first date in
  the window; seeding it from *today* silently truncates far windows (`tests/scraper.window.test.js`).

**Admin surface.** `middleware/adminAuth.js` is the single credential check, used by the
admin router, the `/admin` page, and `POST /api/refresh`. It fails closed: no
`ADMIN_API_KEY` set means 500, not open access. The dashboard is opened as
`/admin?apiKey=<key>`; `public/admin.js` reads that key, strips it from the URL bar, and
sends it as `X-Admin-API-Key` on every admin fetch.

**CSP has no `script-src 'unsafe-inline'`.** Keep it that way: no inline `<script>`
blocks and no `onclick=` attributes in `public/*.html` (use `data-action` + a delegated
listener, as `admin.js` does). Everything the app loads is same-origin — no CDNs.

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

**Cache-busting gotcha:** `public/index.html` references `style.css?v=X` / `script.js?v=X` / `AutoComplete.js?v=X` / `manifest.json?v=X` (all currently `5.2.0`, keep them in lockstep). On DigitalOcean these query strings are served as-committed and static assets get 1-year immutable cache headers (`server.js`), so **bump the `?v=` when editing CSS/JS**. The Pages workflow injects the commit SHA automatically, but DO does not.

**Generated assets.** `public/icon-*.png`, `apple-touch-icon.png`, and `screenshot-*.png` are generated, not hand-made — regenerate with `npm run assets:all` (needs Chrome) after changing `favicon.svg` or the UI, rather than editing them. `scripts/lib/cdp.js` is a small DevTools-protocol client used by the screenshot and layout-audit scripts; the screenshots need real device emulation (`mobile: true`), since a bare `--window-size` lays the page out desktop-style and produces clipped captures. `?screenshot=1` suppresses the service worker and polling timers so headless Chrome can reach idle.

## Deployment

Two deployments from `main`:
- **DigitalOcean App Platform** (primary, https://ccscraper.littlebrain.one behind Cloudflare): auto-deploys on push; 512MB Basic tier, so be memory-conscious. `/health` is the DO health check.
- **GitHub Pages** (static fallback): `.github/workflows/deploy-optimized.yml` runs tests + lint, rebuilds `lineup.json` (365 days) every 2 hours, deploys `public/` only when data changed. The same workflow health-checks the DO app after pushes.

## Configuration

`.env` (see `dotenv_example`) overrides `config/default.js`. Key vars: `PORT`, `NODE_ENV`, `CRON_DATA_REFRESH` / `CRON_DATA_REFRESH_MID` / `CRON_DATA_REFRESH_FAR` (refresh tiers), `SCRAPE_DAYS_AHEAD` (horizon, default 90), `LOG_LEVEL`, `RATE_LIMIT_*`, `CORS_ALLOWED_ORIGINS` (comma-separated; unset = localhost in dev, deny-all in production), `ADMIN_API_KEY` (**required** for `/admin`, admin endpoints, and `POST /api/refresh` — all fail closed if unset), `SCRAPE_ENRICH_RES_ALMOST` (extra per-show request for "almost sold out", off by default), `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY`/`VAPID_SUBJECT` (Web Push; generate with `npx web-push generate-vapid-keys`).

Node version is pinned in four places that must agree: `.nvmrc`, `package.json` engines, the `Dockerfile`, and `NODE_VERSION` in the workflow. Currently **22**.

## Conventions

- ESLint standard config: 4-space indent, semicolons, max line 120. Unused vars allowed with `_` prefix.
- Backend is CommonJS `.js` throughout (no TypeScript).
- Per-directory `AGENTS.md` files exist (`db/`, `routes/`, `scraper/`, `services/`, `public/`); the worst staleness was corrected in June 2026, but they drift — trust the code over them.
