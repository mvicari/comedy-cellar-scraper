# Outbound politeness toward comedycellar.com — design

Date: 2026-10-04
Status: awaiting review

## Goal

Keep comedycellar.com from rate-limiting or banning us, and go quiet instead of louder
if they ever do. Purely preventative: no throttling has been observed.

Constraint agreed with Matt: **no loss of freshness for days 0-3** (option A). Volume is
cut only where data cannot have changed.

Out of scope: inbound hardening of our own site (separate follow-up), User-Agent or proxy
rotation (evasion, not politeness), slowing the near tier.

## Current state

- Each date costs ~3 requests (API header token, API shows, HTML lineup).
- Droplet, production settings: near ~1,700/day, mid ~1,600/day, far ~100/day.
- The Pages workflow is a second, independent scraper: 365-day horizon every 2 hours from
  GitHub IPs, and `scripts/build-lineup.js#enrichShowsWithAPI` calls the API again per date.
- API path is paced at 1 req/s inside `ComedyCellarAPIClient`; the HTML path is unpaced
  (5 concurrent workers, 100 ms base delay).
- A 429/403 from the API is treated as "fall back to HTML", i.e. one more request.
  `Retry-After` is never read. 500s are retried 3 times. The API client's circuit breaker
  recovers after 30 s and the HTML path bypasses it. Nothing persists across cron ticks.
- The same Chrome User-Agent string is copy-pasted in three files.

## Design

### 1. Gateway: `lib/cellarHttp.js`

One module through which every request to comedycellar.com goes. Exports:

- `request(send, { expect })` — `send` is a function performing the axios call; the gateway
  paces it, classifies the outcome and resolves with the axios response. (A thunk rather
  than raw axios options so call sites and their existing axios-mocking tests stay intact.)
- `USER_AGENT`, `isBlockedError(error)`.
- `getCooldown()` — `{ active, until, level, reason }` for callers and status endpoints.
- `CellarBlockedError` — thrown on a block and on any call made during a cooldown.

Call sites that switch to it (each keeps its own parsing):

- `lib/ComedyCellarAPIClient.js` — session bootstrap, header token, shows.
- `comprehensive-scraper.js#scrapeVenueDate` — HTML lineup.
- `scraper/reservation.js` — optional "almost sold out" enrichment.
- `scripts/build-lineup.js` reaches it through the API client and scraper.

**Pacing.** A single global FIFO queue; consecutive requests are spaced by
`config.scraping.minGapMs` (`SCRAPE_MIN_GAP_MS`, default 1000) plus up to 30% jitter.
Slots are reserved synchronously so concurrent callers cannot compute the same slot.
The API client's `rateLimiter`/`enforceRateLimit` and the scraper's adaptive-delay and
consecutive-error backoff are removed; the gateway replaces them. Worker concurrency
stays at 5 (it now only bounds in-flight parsing, not request rate).

**Classification.**

| Class | Condition | Effect |
|---|---|---|
| ok | 2xx with the expected body type | returned |
| blocked | 429, 403, or a body that is an HTML document (`<!doctype`/`<html`) where the caller declared `expect: 'json'`; judged on the body, never on `Content-Type` | open cooldown, throw `CellarBlockedError` |
| transient | 5xx, timeout, network error | thrown as today; callers may retry |

**User-Agent.** One constant in the gateway, keeping the current Chrome string. Trying an
honest identifying UA is a deliberate later experiment, not part of this change.

### 2. Cooldown

- Length: `Retry-After` (seconds or HTTP date) clamped to 1 minute–24 hours; otherwise a
  ladder of 15 min → 1 h → 6 h for consecutive blocks. The first successful request after
  a cooldown resets the ladder to level 0.
- Persisted to `data/cellar-cooldown.json` (`until`, `level`, `reason`, `since`) with
  `writeFileAtomic`, loaded at boot. A missing or corrupt file means "no cooldown".
  A redeploy mid-cooldown therefore stays quiet, including the startup full-horizon scrape.
- While active, `request()` throws without touching the network.
- Transient handling is unchanged except that API 500s are retried once
  (`API_RETRY_ATTEMPTS` default 3 → 1).
- The API client's circuit breaker and per-date fallback optimizer are left alone; they
  govern API-vs-HTML choice, which is orthogonal.

### 3. Scraper, service and scheduler

- `comprehensive-scraper.js`: a `CellarBlockedError` from the API path does **not** fall
  back to HTML. On the first block the run stops picking new dates; that date and all
  unvisited dates are added to `failedDates`, so `preserveShowsForFailedDates()` keeps
  their previous lineups. The empty-day abort is unaffected.
- `LineupService.refreshLineup()`: returns early (no scrape, state untouched) when a
  cooldown is active, logging one line per skipped call. This also covers the
  `getLineup()` stale-data safety net and the startup scrape.
- `POST /api/refresh`: during a cooldown responds 503 with the cooldown end time. No
  override flag.
- `/api/stats` includes the cooldown state (`outbound.cooldown`). The admin page is not
  changed, so there are no frontend edits.

### 4. Volume cuts

- **Mid tier** default cron `7,37 * * * *` → `7 */2 * * *` (~1,600 → ~400 requests/day).
- **Horizon 60 days** on both hosts. Production sets `SCRAPE_DAYS_AHEAD=30` in
  `/etc/comedy-cellar.env`; that becomes 60 (manual step on the droplet). The far tier
  then covers days 15-60 twice a day: ~100 → at most ~280 requests/day, less whenever the
  21-empty-day abort triggers.
- **Pages build** stops scraping in normal operation. The workflow fetches
  `https://ccscraper.littlebrain.one/lineup.json`; if it is valid JSON with a non-empty
  `shows` array and `lastUpdated` under 6 hours old, it is deployed as is. Otherwise the
  workflow falls back to `node scripts/build-lineup.js` with `DAYS_AHEAD=60`. While the
  droplet's `/api/stats` reports an active cooldown (`outbound.cooldown.active`) its lineup
  is accepted regardless of age, so Actions does not scrape during a cooldown. A fallback
  scrape that gets blocked writes nothing and fails the step.
  The Pages copy's horizon drops from 365 days to 60.

Expected droplet total: ~3,400 → ~2,400 requests/day, paced at ≤1 req/s, and near zero
from GitHub Actions.

### 5. Testing

Jest, axios mocked, fake timers. New `tests/lib/cellarHttp.test.js`:

- spacing holds under concurrent callers;
- 429, 403 and HTML-instead-of-JSON classify as blocked; 5xx and timeouts as transient;
- `Retry-After` in seconds and as a date, with clamping;
- ladder escalation and reset on success;
- cooldown persisted, reloaded, and tolerant of a corrupt file;
- no network call while a cooldown is active.

Extended existing suites:

- scraper: a block aborts the run, skips the HTML fallback, and reports the remaining
  dates as failed;
- `LineupService`: refresh during cooldown leaves state untouched;
- routes: `POST /api/refresh` returns 503 during cooldown;
- `ComedyCellarAPIClient` and scraper tests updated for the removed limiter/backoff;
- `config.tiers` test updated for the mid-tier default.

No frontend changes, so no `?v=` bump.

### Docs

`CLAUDE.md` (tier table, horizon, cooldown, Pages behaviour), `dotenv_example`
(`SCRAPE_MIN_GAP_MS`), `deploy/README.md` (the `SCRAPE_DAYS_AHEAD=60` step), and
`data/cellar-cooldown.json` added to `.gitignore` if `data/` is not already ignored.

## Rollout

1. Merge and deploy the code (cooldown + pacing active immediately).
2. Edit `/etc/comedy-cellar.env` on the droplet: `SCRAPE_DAYS_AHEAD=60`, restart.
3. The next scheduled Pages run picks up the copy-from-droplet step.

## Open follow-ups (not in this change)

- Try an identifying User-Agent.
- Inbound hardening audit.
- Option B (adaptive near-tier cadence) if volume ever needs to drop further.
