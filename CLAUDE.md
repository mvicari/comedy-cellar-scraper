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
1. `comprehensive-scraper.js` fetches each date via the Cellar's reservations API (`lib/ComedyCellarAPIClient.js`), falling back to and enriching with HTML scraping (`scraper/parsing.js` via Cheerio). Bounded concurrency; every request goes through `lib/cellarHttp.js`, which spaces them (`SCRAPE_MIN_GAP_MS`, default 1 s) and, on a 429/403/HTML challenge page, opens a cooldown (Retry-After, else 15 min → 1 h → 6 h) persisted to `data/cellar-cooldown.json`. A blocked scrape aborts; stops after 21 consecutive empty days (`config.scraping.maxEmptyDays`), counted **from the first date in the window**. Horizon: `config.scraping.daysAhead` (`SCRAPE_DAYS_AHEAD`), default 30. Dates are generated as New York calendar days (`addDaysToYMD` in `scraper/time.js`), never by adding 24h. The result carries `failedDates` for dates where every source failed or that a block left unfetched.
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
| mid | 4-14 | `7 */2 * * *` (`CRON_DATA_REFRESH_MID`) | lineups start appearing |
| far | 15-horizon | `23 4,16 * * *` (`CRON_DATA_REFRESH_FAR`) | recurring specials only |

Minute offsets are staggered so the tiers never fire together. Mechanics:
- `LineupService.refreshLineup({ startOffset, daysAhead })` scrapes one window and
  **merges** it into state via `mergeWindowIntoState()`: shows dated inside the window
  are replaced wholesale (so cancellations propagate), shows outside are preserved,
  past shows are dropped. Calling it with no arguments does a full replace.
- Before the window is merged, `preserveShowsForFailedDates()` carries the previous shows
  over for any `failedDates`, so a transient failure never deletes a day's lineup. A scrape
  that returns no shows at all leaves state untouched.
- The API never lists comedians; lineups come only from the HTML page. When the API answers but
  that page fails, the date lands in `missingDetailDates` and `preserveMissingDetails()` keeps the
  previous lineups while taking availability and cancellations from the API. The reverse
  (`missingApiDates`) goes through `preserveShowsMissingFromPage()`, since the page lists only
  shows with a lineup or title. The API client returns `null` for a failed or skipped request and
  `{ shows: [] }` for a day without shows; after one failure it skips every date for a minute.
- `getLineup()` only starts a scrape itself as a safety net (data older than
  `STALE_REFRESH_SECONDS`, default 1800). Only those request-triggered refreshes stamp
  `lastRefreshAttemptAt`; scheduled tiers never use up that cooldown.
- Identical in-flight windows are deduped (`pendingRefreshes`); different windows are
  serialized through `refreshChain` so two scrapes never overlap and no tier is dropped.
- While a cooldown is active `refreshLineup()` returns without scraping and
  `POST /api/refresh` answers 503; `/api/stats` shows it under `outbound.cooldown`.
  **Never call axios against comedycellar.com directly** — wrap it in `cellarHttp.request()`.
- **If you add a tier, check the empty-day abort.** It measures from the first date in
  the window; seeding it from *today* silently truncates far windows (`tests/scraper.window.test.js`).

**Admin surface.** `middleware/adminSession.js` (sessions in SQLite via
`middleware/SQLiteSessionStore.js`, CSRF on state-changing requests) protects the admin
router, the `/admin` page and `POST /api/refresh`; `ADMIN_API_KEY` is the login credential
and is also accepted as the `X-Admin-API-Key` header. It fails closed when unset. The admin
cookie is `secure`, so login only works over HTTPS (test it on the droplet, not locally).

**CSP has no `script-src 'unsafe-inline'`.** Keep it that way: no inline `<script>`
blocks and no `onclick=` attributes in `public/*.html` (use `data-action` + a delegated
listener, as `admin.js` does). Everything the app loads is same-origin — no CDNs. CORS always allows the page's own origin (module scripts send an `Origin` header even same-origin); other origins must be in `CORS_ALLOWED_ORIGINS`.

**SQLite/Drizzle is NOT in the lineup data path** — lineup persistence is the JSON files above — but it is live: admin sessions and the admin stats endpoints use it (`db/`, `services/DatabaseService.js`), and migrations run at boot. There is no WebSocket layer — updates reach users via re-fetch only.

**Web Push** (`services/PushService.js`, `routes/push.js`): after each refresh, the new show list is diffed against the previous one and subscribers whose favorited comedians were newly added to an upcoming lineup get a notification. Disabled unless `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY` env vars are set. Subscriptions persist to `data/push-subscriptions.json` (gitignored). Route-mount order matters in `server.js`: the admin router applies auth middleware to everything that reaches it, so push routes must be mounted before it.

**Domain fact that explains the data shape:** the Comedy Cellar publishes regular-show lineups only ~2 days ahead (weekends often later), so most shows in the scrape horizon legitimately have zero comedians ("lineup TBA") until close to the date. The few far-future shows with lineups are recurring titled specials the reservations API knows early. This is why the frontend defaults to "Has lineup" and collapses TBA rows — it is not a scraper bug.

**The merge logic is the trickiest code.** `mergeHtmlShows()` (`scraper/mergeHtmlShows.js`) matches API shows to HTML shows by timestamp → reservation URL → fuzzy venue+time (±5 min), then merges comedians/bios/locations field-by-field. A timestamp or URL match is ignored when the start times disagree: the page's `showid`s are sometimes 5 hours off and then point at another show. Specials often name no venue on the page; the parser then defaults to MacDougal and sets `venueGuessed`, and they match by time and title instead so the API's venue wins. Venue identity is messy throughout: the same venue appears as `venue`, `location`, `cityCode`, `roomId`, normalized via `venueKey()` (lowercase, strip non-letters) and the alias map in `constants/venues.js` (duplicated inline in `public/script.js`).

**Frontend** (`public/`, no framework, no build):
- `script.js` — an ES module (helpers in `modules/*.mjs`): fetch, client-side filters (date/weekend/location/lineup-status/search/favorites), URL query-param sync, paginated render with infinite scroll and per-date "lineup TBA" collapse, calendar popup, comedian bio tooltips, ICS export, dark mode, pull-to-refresh, localStorage favorites with push-notification opt-in. "Today", the quick chips and the calendar use the **New York** date (`venueDate()` in `modules/date-utils.mjs`), not the viewer's.
- **render() pagination is subtle:** the list renders in 20-item pages and only *appends* when the render is exactly the next page of an unchanged item list. Anything that shifts item positions (TBA expand/collapse, new data) must set `paginationState.structuralDirty = true` so render() repaints all rendered pages. Favorite toggles update the DOM in place via `syncFavoriteMarkup()` instead of re-rendering. Infinite scroll observes the viewport, not `<main>`.
- `AutoComplete.js` — search suggestions: plain substring match over comedian names, venues, and special-show titles (no fuzzy lib).
- `styles/markdown.css` — the only stylesheet, self-contained (no `@import`s). The page is meant to read like a rendered Markdown document: non-sticky header, footer in normal flow, show rows as a three-cell grid (`.show-time` / `.show-main` / `.show-ctas`), comma-separated comedian names. Design tokens are in `:root` (light: warm paper, pine accent) and `body.dark-mode`. Run `npm run audit:css` after removing frontend features.
- `sw.js` — service worker: precaches exactly the versioned URLs the page requests; network-first for `/styles/`, scripts, modules and `.json`. Bump the cache names when changing caching behavior.

**Cache-busting gotcha:** every asset reference carries `?v=7.0.1` — the stylesheet, scripts and manifest in `index.html`, the module imports inside `script.js`, and the precache list in `sw.js` (a frontend test checks they agree). The server sends `immutable, max-age=1y` only for requests with a `?v=` query; unversioned JS/CSS revalidate. So **bump the version everywhere when editing CSS/JS**. The Pages workflow rewrites the `?v=` values in `index.html` to the commit SHA.

**Generated assets.** `public/icon-*.png`, `apple-touch-icon.png`, and `screenshot-*.png` are generated, not hand-made — regenerate the icons with `npm run assets:icons` (needs Chrome) after changing `favicon.svg`. The two manifest screenshots are 1280x720 and 390x844 captures of the running app; `scripts/generate-screenshots.js` predates the current frontend (it relies on a `?screenshot=1` flag that no longer exists), so capture them by hand. `scripts/lib/cdp.js` is a small DevTools-protocol client used by the screenshot and layout-audit scripts; the screenshots need real device emulation (`mobile: true`), since a bare `--window-size` lays the page out desktop-style and produces clipped captures. `?screenshot=1` suppresses the service worker and polling timers so headless Chrome can reach idle.

## Deployment

- **DigitalOcean Droplet** (primary, https://ccscraper.littlebrain.one): Docker Compose + Caddy. Deploy with **`npm run deploy`** (ships `git archive HEAD` over SSH and runs `deploy/deploy.sh` there: backup, build, health gate, automatic rollback — see `deploy/README.md`). Pushes to `main` also deploy via the `deploy-droplet` Actions job when the `DROPLET_DEPLOY` repository variable is `true`. Only committed content is ever deployed. 1 GB RAM, so be memory-conscious. Production env sets `SCRAPE_DAYS_AHEAD=60` and `CRON_DATA_REFRESH=*/10 * * * *`. `deploy.sh` keeps the previous tree in `/opt/comedy-cellar.prev` and the previous image as `comedy-cellar-scraper:prev`.
  Two droplet gotchas: fail2ban bans an IP for ~10 minutes after a few failed or bare SSH connections (a `nc -z` port probe counts), so never probe port 22 and keep to one SSH session at a time; and `systemd-resolved` routes lookups through Tailscale and has failed once — if a build cannot resolve Docker Hub, `sudo systemctl restart systemd-resolved`.
- **GitHub Pages** (static fallback): `.github/workflows/deploy-optimized.yml` runs lint + tests (`test` job) on every run and `npm audit` high (`audit` job) on pushes, PRs and manual runs. The 2-hourly schedule skips the audit, since a new advisory against an unchanged commit would email a failure every run; `weekly-audit.yml` checks for those on Mondays. `deploy-pages` needs only `test`; `deploy-droplet` needs both. Every 2 hours it copies the droplet's `lineup.json` (falling back to its own 60-day scrape only when the droplet is unreachable or over 6 hours stale; a stale copy is still accepted while the droplet reports a cooldown, and a blocked fallback scrape writes nothing and fails the step), and deploys `public/` only when data changed. Its `verify-digitalocean` job is only an uptime probe.
  The Pages upload and deploy share one job, and GitHub's artifact listing can lag the upload (actions/deploy-pages#451), so the job waits until the run lists the `github-pages` artifact and retries the deploy once. **Never "Re-run" a failed Pages deploy**: the re-run uploads a second `github-pages` artifact into the same run and the deploy then fails on "Multiple artifacts". Start a fresh run instead (`gh workflow run deploy-optimized.yml`).

To run locally without hammering comedycellar.com: `SCRAPE_DAYS_AHEAD=2` plus the three `CRON_DATA_REFRESH*` vars set to a yearly expression gives one three-date scrape at boot. The server rewrites the tracked `public/lineup.json`; `git checkout public/lineup.json` afterwards.

## Configuration

`.env` (see `dotenv_example`) overrides `config/default.js`. Key vars: `PORT`, `NODE_ENV`, `CRON_DATA_REFRESH` / `CRON_DATA_REFRESH_MID` / `CRON_DATA_REFRESH_FAR` (refresh tiers), `SCRAPE_DAYS_AHEAD` (horizon, default 30), `SCRAPE_MIN_GAP_MS` (minimum gap between Cellar requests, default 1000), `STALE_REFRESH_SECONDS`, `LOG_LEVEL`, `RATE_LIMIT_*`, `CORS_ALLOWED_ORIGINS` (comma-separated; unset = localhost in dev, deny-all in production), `ADMIN_API_KEY` (**required** for `/admin`, admin endpoints, and `POST /api/refresh` — all fail closed if unset), `SESSION_SECRETS` / `ADMIN_ALLOWED_ORIGINS` (admin sessions), `SCRAPE_ENRICH_RES_ALMOST` (extra per-show request for "almost sold out", off by default), `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY`/`VAPID_SUBJECT` (Web Push; generate with `npx web-push generate-vapid-keys`).

**Cheerio shim.** Cheerio 1.2.0 depends on `domutils`, `parse5` and `css-what` versions with known vulnerabilities, so `package.json` `overrides` force patched ones, and `compat/domutils` re-exports `domutils` 4 with the `isTag` export Cheerio's selector engine still needs. Those packages are ESM-only, hence the `transformIgnorePatterns` in `jest.config.js` and the Node 22.12 minimum. When a Cheerio release depends on patched versions itself, delete the shim, the overrides, the Jest transform and the Dockerfile `COPY compat/domutils` line together.

Node version is pinned in four places that must agree: `.nvmrc`, `package.json` engines, the `Dockerfile`, and `NODE_VERSION` in the workflow. Currently **22**.

## Conventions

- ESLint standard config: 4-space indent, semicolons, max line 120. Unused vars allowed with `_` prefix.
- Backend is CommonJS `.js` throughout (no TypeScript).
- Per-directory `AGENTS.md` files exist (`db/`, `routes/`, `scraper/`, `services/`, `public/`); the worst staleness was corrected in June 2026, but they drift — trust the code over them.
