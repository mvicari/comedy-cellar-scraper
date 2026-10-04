# Outbound Politeness Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Route every request to comedycellar.com through one paced gateway that detects a block and goes quiet, and cut request volume where data cannot have changed.

**Architecture:** A new module `lib/cellarHttp.js` wraps each outbound axios call: it spaces requests globally, classifies responses, and on a block (429/403/HTML challenge) opens a persisted cooldown during which nothing is sent. The scraper aborts on a block and reports unfetched dates as failed so `LineupService` keeps their previous lineups. The Pages workflow copies the droplet's `lineup.json` instead of scraping.

**Tech Stack:** Node 22, CommonJS, axios, Jest 30 (fake timers), GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-10-04-outbound-politeness-design.md`

## Global Constraints

- No loss of freshness for days 0-3: the near-tier cron is not touched.
- No User-Agent or proxy rotation. One `USER_AGENT` constant, same Chrome string as today.
- Minimum gap between any two requests to the Cellar: `SCRAPE_MIN_GAP_MS`, default 1000, plus up to 30% jitter.
- Cooldown: `Retry-After` clamped to 1 minute–24 hours, otherwise 15 min → 1 h → 6 h; reset by the first success after it expires.
- Cooldown file: `data/cellar-cooldown.json`, written via temp file + rename; missing or corrupt means "no cooldown".
- Mid tier default cron: `7 */2 * * *`. API 500 retries default: 1. Horizon: 60 days (Pages fallback and production env).
- A block must never delete a lineup: unfetched dates go into `failedDates`.
- No frontend changes, so no `?v=` bump.
- ESLint standard: 4-space indent, semicolons, max line 120. Backend is CommonJS.
- Work on a branch named `outbound-politeness`, not `main`.

## Review Focus

Each line has its test in the task named.

1. The HTML-lineup endpoint may answer JSON with a `text/html` content type. That must not read as a block, or every scrape would trigger a 15-minute self-imposed outage. Classification is on the body only. (Task 2)
2. Two requests in flight when the Cellar starts blocking both come back 429. The ladder must move one rung, not two. (Task 2)
3. Requests already queued behind the pacing gap when a block lands must not be sent. (Task 2)
4. `Retry-After: 0`, a date in the past, or garbage must not produce a zero-length or NaN cooldown. (Task 2)
5. An empty, truncated or hand-edited `cellar-cooldown.json` at boot must not crash the server or wedge it in a cooldown. (Task 2)

Known and accepted: `POST /api/refresh` returning 503 during a cooldown counts toward `adminAuthLimiter` (10 non-2xx per 15 minutes).

## File Structure

| File | Responsibility |
|---|---|
| `lib/cellarHttp.js` (new) | Pacing, classification, cooldown state and persistence |
| `lib/ComedyCellarAPIClient.js` | API calls go through the gateway; own rate limiter removed |
| `comprehensive-scraper.js` | HTML call goes through the gateway; run aborts on a block |
| `scraper/reservation.js` | Enrichment call goes through the gateway |
| `services/LineupService.js` | Skip refresh during cooldown; report it in stats |
| `routes/api.js` | `POST /api/refresh` answers 503 during cooldown |
| `config/default.js` | `minGapMs`, mid-tier cron, retry default |
| `scripts/fetch-droplet-lineup.js` (new) | Copy the droplet's lineup for the Pages build |
| `.github/workflows/deploy-optimized.yml` | Copy first, scrape only as fallback |

---

### Task 1: Configuration

**Files:**
- Modify: `config/default.js`
- Modify: `tests/config.test.js`
- Modify: `dotenv_example`

**Interfaces:**
- Produces: `config.scraping.minGapMs` (number, ms), `config.cron.dataRefreshMid === '7 */2 * * *'` by default, `config.api.retryAttempts === 1` by default. `config.scraping.delayMs` no longer exists.

- [ ] **Step 1: Update the config tests**

In `tests/config.test.js`:

- In the array of env names near the top, replace `'SCRAPE_DELAY_MS'` with `'SCRAPE_MIN_GAP_MS'` and add `'CRON_DATA_REFRESH_MID'`.
- Replace `SCRAPE_DELAY_MS: '75',` with `SCRAPE_MIN_GAP_MS: '750',`.
- Replace `delayMs: 75,` with `minGapMs: 750,`.
- Replace `['SCRAPE_DELAY_MS', '49'],` with `['SCRAPE_MIN_GAP_MS', '249'],`.
- Add this test inside the same `describe` as the override test:

```js
    test('outbound politeness defaults', () => {
        const config = loadConfig({});

        expect(config.scraping.minGapMs).toBe(1000);
        expect(config.scraping).not.toHaveProperty('delayMs');
        expect(config.api.retryAttempts).toBe(1);
        expect(config.cron.dataRefreshMid).toBe('7 */2 * * *');
    });
```

- [ ] **Step 2: Run and watch it fail**

Run: `npm test -- tests/config.test.js`
Expected: FAIL (`minGapMs` undefined, `retryAttempts` 3, mid cron `7,37 * * * *`).

- [ ] **Step 3: Change the config**

In `config/default.js`:

```js
        retryAttempts: parseInteger('API_RETRY_ATTEMPTS', 1, { min: 0 }),
```

```js
        dataRefreshMid: process.env.CRON_DATA_REFRESH_MID || '7 */2 * * *', // mid tier: every 2 hours
```

Replace the `delayMs` line in `scraping` with:

```js
        // Minimum gap between any two requests to comedycellar.com (enforced in lib/cellarHttp)
        minGapMs: parseInteger('SCRAPE_MIN_GAP_MS', 1000, { min: 250 }),
```

In `dotenv_example`, replace `SCRAPE_DELAY_MS=100` with `SCRAPE_MIN_GAP_MS=1000` and `CRON_DATA_REFRESH_MID=7,37 * * * *` with `CRON_DATA_REFRESH_MID=7 */2 * * *`.

- [ ] **Step 4: Run the tests**

Run: `npm test -- tests/config.test.js tests/config.tiers.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add config/default.js tests/config.test.js dotenv_example
git commit -m "feat: pacing gap config, 2-hourly mid tier, single API retry"
```

---

### Task 2: The gateway

**Files:**
- Create: `lib/cellarHttp.js`
- Create: `tests/lib/cellarHttp.test.js`
- Modify: `.gitignore`

**Interfaces:**
- Consumes: `config.scraping.minGapMs`.
- Produces:
  - `request(send, { expect } = {})` — `send` is `() => Promise<AxiosResponse>`; resolves with that response; rejects with `CellarBlockedError` on a block or during a cooldown; rethrows any other error from `send`. `expect: 'json'` enables the HTML-challenge check.
  - `getCooldown()` → `{ active: boolean, until: string|null, level: number, reason: string|null }` (`until` is ISO).
  - `isBlockedError(error)` → boolean (checks `error.isCellarBlocked`).
  - `USER_AGENT` (string), `CellarBlockedError` (class).

- [ ] **Step 1: Write the failing tests**

Create `tests/lib/cellarHttp.test.js`:

```js
/**
 * Gateway tests: every request to comedycellar.com is paced here, and a block makes
 * the whole process go quiet instead of retrying.
 */
jest.mock('fs');
jest.mock('../../utils/logger', () => ({
    child: () => ({ info: jest.fn(), error: jest.fn(), debug: jest.fn(), warn: jest.fn() })
}));
jest.mock('../../config/default', () => ({ scraping: { minGapMs: 1000 } }));

const START = Date.parse('2026-10-04T12:00:00.000Z');
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

const respond = (status, data = {}, headers = {}) => jest.fn(async () => ({ status, data, headers }));

describe('cellarHttp', () => {
    let fs;
    let cellarHttp;

    // Fresh module state per test; `fileContents` is what the cooldown file holds at boot.
    const loadGateway = (fileContents) => {
        jest.resetModules();
        fs = require('fs');
        fs.readFileSync.mockImplementation(() => {
            if (fileContents === undefined) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
            return fileContents;
        });
        cellarHttp = require('../../lib/cellarHttp');
    };

    const untilMs = () => Date.parse(cellarHttp.getCooldown().until);
    const block = (headers) => expect(cellarHttp.request(respond(429, '', headers)))
        .rejects.toMatchObject({ isCellarBlocked: true });

    beforeEach(() => {
        jest.useFakeTimers();
        jest.setSystemTime(START);
        jest.spyOn(Math, 'random').mockReturnValue(0);
        loadGateway();
    });

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    describe('pacing', () => {
        test('spaces concurrent callers by the minimum gap', async () => {
            const sent = [];
            const calls = [0, 1, 2].map(i => cellarHttp.request(async () => {
                sent.push(i);
                return { status: 200, data: {} };
            }));

            await jest.advanceTimersByTimeAsync(0);
            expect(sent).toEqual([0]);
            await jest.advanceTimersByTimeAsync(999);
            expect(sent).toEqual([0]);
            await jest.advanceTimersByTimeAsync(1);
            expect(sent).toEqual([0, 1]);
            await jest.advanceTimersByTimeAsync(1000);
            await Promise.all(calls);
            expect(sent).toEqual([0, 1, 2]);
        });

        test('a request queued behind a block is never sent', async () => {
            const queued = respond(200);
            const first = cellarHttp.request(respond(429, ''));
            const second = cellarHttp.request(queued);
            first.catch(() => null);
            second.catch(() => null);

            await jest.advanceTimersByTimeAsync(1000);

            await expect(first).rejects.toMatchObject({ isCellarBlocked: true });
            await expect(second).rejects.toMatchObject({ isCellarBlocked: true });
            expect(queued).not.toHaveBeenCalled();
        });
    });

    describe('classification', () => {
        test.each([429, 403])('a %i response opens a cooldown', async (status) => {
            await expect(cellarHttp.request(respond(status, ''))).rejects.toMatchObject({ isCellarBlocked: true });
            expect(cellarHttp.getCooldown()).toMatchObject({ active: true, level: 1, reason: `HTTP ${status}` });
        });

        test('an axios error carrying a 429 opens a cooldown', async () => {
            const send = jest.fn(async () => {
                throw Object.assign(new Error('Request failed'), { response: { status: 429, headers: {} } });
            });

            await expect(cellarHttp.request(send)).rejects.toMatchObject({ isCellarBlocked: true });
            expect(cellarHttp.getCooldown().active).toBe(true);
        });

        test('an HTML document where JSON was expected opens a cooldown', async () => {
            const send = respond(200, '<!DOCTYPE html><html><title>Just a moment...</title></html>');

            await expect(cellarHttp.request(send, { expect: 'json' })).rejects.toMatchObject({ isCellarBlocked: true });
        });

        test('an HTML document is fine when the caller did not expect JSON', async () => {
            const send = respond(200, '<!DOCTYPE html><html></html>');

            await expect(cellarHttp.request(send)).resolves.toMatchObject({ status: 200 });
            expect(cellarHttp.getCooldown().active).toBe(false);
        });

        test('parsed JSON served with a text/html content type is not a block', async () => {
            const send = respond(200, { show: { html: '<div></div>' } }, { 'content-type': 'text/html; charset=UTF-8' });

            await expect(cellarHttp.request(send, { expect: 'json' })).resolves.toMatchObject({ status: 200 });
            expect(cellarHttp.getCooldown().active).toBe(false);
        });

        test('a 500 response and a network error pass through without a cooldown', async () => {
            await expect(cellarHttp.request(respond(500))).resolves.toMatchObject({ status: 500 });

            jest.setSystemTime(START + 5000);
            const timeout = new Error('timeout of 10000ms exceeded');
            await expect(cellarHttp.request(jest.fn(async () => { throw timeout; }))).rejects.toBe(timeout);

            expect(cellarHttp.getCooldown()).toMatchObject({ active: false, level: 0 });
        });

        test('during a cooldown nothing is sent', async () => {
            await block();
            const send = respond(200);

            await expect(cellarHttp.request(send)).rejects.toMatchObject({ isCellarBlocked: true });
            expect(send).not.toHaveBeenCalled();
        });

        test('isBlockedError recognises only gateway blocks', async () => {
            const error = await cellarHttp.request(respond(429, '')).catch(e => e);

            expect(cellarHttp.isBlockedError(error)).toBe(true);
            expect(cellarHttp.isBlockedError(new Error('timeout'))).toBe(false);
            expect(cellarHttp.isBlockedError(null)).toBe(false);
        });
    });

    describe('cooldown length', () => {
        test.each([
            ['120', 2 * MINUTE],
            ['0', MINUTE],
            ['5', MINUTE],
            ['999999', 24 * HOUR],
            [new Date(START + 10 * MINUTE).toUTCString(), 10 * MINUTE],
            [new Date(START - HOUR).toUTCString(), MINUTE],
            ['soon', 15 * MINUTE]
        ])('Retry-After %s', async (header, expected) => {
            await block({ 'retry-after': header });

            expect(untilMs() - START).toBe(expected);
        });

        test('consecutive blocks climb 15 min, 1 h, 6 h and stay there', async () => {
            const lengths = [];
            let now = START;
            for (let i = 0; i < 4; i++) {
                jest.setSystemTime(now);
                await block();
                lengths.push(untilMs() - now);
                now = untilMs() + 1000;
            }

            expect(lengths).toEqual([15 * MINUTE, HOUR, 6 * HOUR, 6 * HOUR]);
        });

        test('a success after the cooldown resets the ladder', async () => {
            await block();
            jest.setSystemTime(START + 16 * MINUTE);
            await cellarHttp.request(respond(200));
            expect(cellarHttp.getCooldown()).toMatchObject({ active: false, level: 0 });

            await block();
            expect(untilMs() - (START + 16 * MINUTE)).toBe(15 * MINUTE);
        });

        test('two in-flight requests that are both blocked move the ladder one rung', async () => {
            let releaseSlow;
            const slow = cellarHttp.request(() => new Promise((resolve) => { releaseSlow = resolve; }));
            const fast = cellarHttp.request(respond(429, ''));
            slow.catch(() => null);
            fast.catch(() => null);

            await jest.advanceTimersByTimeAsync(1000);
            await expect(fast).rejects.toMatchObject({ isCellarBlocked: true });
            const until = cellarHttp.getCooldown().until;

            releaseSlow({ status: 429, data: '', headers: {} });
            await expect(slow).rejects.toMatchObject({ isCellarBlocked: true });

            expect(cellarHttp.getCooldown()).toMatchObject({ level: 1, until });
        });
    });

    describe('persistence', () => {
        test('a block is written via temp file and rename', async () => {
            await block();

            const [tmpPath, contents] = fs.writeFileSync.mock.calls[0];
            expect(tmpPath).toMatch(/cellar-cooldown\.json\.\d+\.tmp$/);
            expect(JSON.parse(contents)).toMatchObject({
                until: new Date(START + 15 * MINUTE).toISOString(),
                level: 1,
                reason: 'HTTP 429'
            });
            expect(fs.renameSync).toHaveBeenCalledWith(tmpPath, expect.stringMatching(/cellar-cooldown\.json$/));
        });

        test('an active cooldown survives a restart', async () => {
            loadGateway(JSON.stringify({
                until: new Date(START + 30 * MINUTE).toISOString(), level: 2, reason: 'HTTP 429'
            }));
            const send = respond(200);

            expect(cellarHttp.getCooldown()).toMatchObject({ active: true, level: 2 });
            await expect(cellarHttp.request(send)).rejects.toMatchObject({ isCellarBlocked: true });
            expect(send).not.toHaveBeenCalled();
        });

        test('an expired cooldown keeps its rung until a request succeeds', async () => {
            loadGateway(JSON.stringify({
                until: new Date(START - MINUTE).toISOString(), level: 2, reason: 'HTTP 429'
            }));

            expect(cellarHttp.getCooldown().active).toBe(false);
            await block();
            expect(untilMs() - START).toBe(6 * HOUR);
        });

        test.each(['', '{"until":', 'null', '{"until":"never","level":"x"}', '[]'])(
            'a damaged cooldown file (%j) means no cooldown',
            async (contents) => {
                loadGateway(contents);

                expect(cellarHttp.getCooldown()).toEqual({ active: false, until: null, level: 0, reason: null });
                await expect(cellarHttp.request(respond(200))).resolves.toMatchObject({ status: 200 });
            }
        );

        test('a failed write does not turn a block into a crash', async () => {
            fs.writeFileSync.mockImplementation(() => { throw new Error('ENOSPC'); });

            await block();
            expect(cellarHttp.getCooldown().active).toBe(true);
        });
    });
});
```

- [ ] **Step 2: Run and watch it fail**

Run: `npm test -- tests/lib/cellarHttp.test.js`
Expected: FAIL with "Cannot find module '../../lib/cellarHttp'".

- [ ] **Step 3: Implement the gateway**

Create `lib/cellarHttp.js`:

```js
/**
 * The only way requests leave for comedycellar.com.
 *
 * Pacing: one global queue, so API and HTML requests together never exceed one per
 * `config.scraping.minGapMs`. Block handling: a 429, a 403, or an HTML page where JSON
 * was expected opens a cooldown during which nothing is sent at all. The cooldown is
 * persisted so a restart or redeploy does not resume hammering a host that asked us to stop.
 */
const fs = require('fs');
const path = require('path');
const logger = require('../utils/logger').child('CellarHttp');
const config = require('../config/default');

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36';
const COOLDOWN_FILE = path.join(process.cwd(), 'data', 'cellar-cooldown.json');
const LADDER_MS = [15 * 60 * 1000, 60 * 60 * 1000, 6 * 60 * 60 * 1000];
const MIN_RETRY_AFTER_MS = 60 * 1000;
const MAX_RETRY_AFTER_MS = 24 * 60 * 60 * 1000;
const JITTER = 0.3;

class CellarBlockedError extends Error {
    constructor(reason, until) {
        super(`comedycellar.com requests paused until ${new Date(until).toISOString()} (${reason})`);
        this.name = 'CellarBlockedError';
        this.isCellarBlocked = true;
        this.until = until;
    }
}

// `level` counts consecutive blocks; it outlives the cooldown itself and is only reset by
// a successful request, so a host that blocks us again straight away gets a longer pause.
let state = { until: 0, level: 0, reason: null, since: null };
let loaded = false;
let nextSlot = 0;

function load() {
    if (loaded) return;
    loaded = true;
    try {
        const saved = JSON.parse(fs.readFileSync(COOLDOWN_FILE, 'utf8'));
        const until = Date.parse(saved.until);
        if (Number.isFinite(until) && Number.isInteger(saved.level) && saved.level >= 0) {
            state = { until, level: saved.level, reason: saved.reason || null, since: saved.since || null };
        }
    } catch (error) {
        // Missing or damaged file: start with no cooldown
    }
}

function persist() {
    try {
        const tmpPath = `${COOLDOWN_FILE}.${process.pid}.tmp`;
        fs.mkdirSync(path.dirname(COOLDOWN_FILE), { recursive: true });
        fs.writeFileSync(tmpPath, JSON.stringify({
            until: new Date(state.until).toISOString(),
            level: state.level,
            reason: state.reason,
            since: state.since
        }));
        fs.renameSync(tmpPath, COOLDOWN_FILE);
    } catch (error) {
        logger.warn('Failed to persist cooldown state:', error.message);
    }
}

/**
 * @param {Object} [headers] - Response headers
 * @param {number} now - Epoch ms
 * @returns {number|null} Cooldown length in ms, or null when the header is absent or unusable
 */
function parseRetryAfter(headers, now) {
    const raw = headers && headers['retry-after'];
    if (raw === undefined || raw === null || raw === '') return null;

    const seconds = Number(raw);
    let ms;
    if (Number.isFinite(seconds)) {
        ms = seconds * 1000;
    } else {
        const at = Date.parse(raw);
        if (!Number.isFinite(at)) return null;
        ms = at - now;
    }
    return Math.min(MAX_RETRY_AFTER_MS, Math.max(MIN_RETRY_AFTER_MS, ms));
}

function openCooldown(reason, headers) {
    const now = Date.now();
    // A request that was already in flight when the cooldown opened must not climb the ladder
    if (now < state.until) return new CellarBlockedError(state.reason, state.until);

    const duration = parseRetryAfter(headers, now) ?? LADDER_MS[Math.min(state.level, LADDER_MS.length - 1)];
    state = { until: now + duration, level: state.level + 1, reason, since: new Date(now).toISOString() };
    persist();
    logger.error(`Blocked by comedycellar.com (${reason}); pausing all requests for ${Math.round(duration / 60000)} min`);
    return new CellarBlockedError(reason, state.until);
}

function noteSuccess() {
    if (state.level > 0 && Date.now() >= state.until) {
        state = { until: 0, level: 0, reason: null, since: null };
        persist();
        logger.info('comedycellar.com is answering again; cooldown ladder reset');
    }
}

function throwIfCoolingDown() {
    if (Date.now() < state.until) throw new CellarBlockedError(state.reason, state.until);
}

function reserveSlot() {
    // Reserve synchronously so concurrent callers each get their own slot
    const gap = config.scraping?.minGapMs ?? 1000;
    const now = Date.now();
    const slot = Math.max(now, nextSlot);
    nextSlot = slot + gap + Math.random() * JITTER * gap;

    const wait = slot - now;
    return wait > 0 ? new Promise((resolve) => setTimeout(resolve, wait)) : Promise.resolve();
}

function isHtmlDocument(data) {
    return typeof data === 'string' && /^\s*<(!doctype|html)/i.test(data);
}

/**
 * Run one request to comedycellar.com.
 * @param {Function} send - Performs the axios call and returns its promise
 * @param {Object} [options]
 * @param {string} [options.expect] - 'json' treats an HTML document body as a block
 * @returns {Promise<Object>} The axios response
 * @throws {CellarBlockedError} On a block, or when called during a cooldown
 */
async function request(send, { expect } = {}) {
    load();
    throwIfCoolingDown();
    await reserveSlot();
    throwIfCoolingDown();

    let response;
    try {
        response = await send();
    } catch (error) {
        const status = error && error.response && error.response.status;
        if (status === 429 || status === 403) throw openCooldown(`HTTP ${status}`, error.response.headers);
        throw error;
    }

    const status = response && response.status;
    if (status === 429 || status === 403) throw openCooldown(`HTTP ${status}`, response.headers);
    if (expect === 'json' && isHtmlDocument(response && response.data)) {
        throw openCooldown('HTML page where JSON was expected', response.headers);
    }
    if (!status || status < 400) noteSuccess();
    return response;
}

/**
 * @returns {{active: boolean, until: string|null, level: number, reason: string|null}}
 */
function getCooldown() {
    load();
    const active = Date.now() < state.until;
    return {
        active,
        until: active ? new Date(state.until).toISOString() : null,
        level: state.level,
        reason: active ? state.reason : null
    };
}

function isBlockedError(error) {
    return Boolean(error && error.isCellarBlocked);
}

module.exports = { request, getCooldown, isBlockedError, CellarBlockedError, USER_AGENT };
```

- [ ] **Step 4: Run the tests**

Run: `npm test -- tests/lib/cellarHttp.test.js`
Expected: PASS, all tests.

- [ ] **Step 5: Ignore the cooldown file**

In `.gitignore`, directly under the `data/push-subscriptions.json` line, add:

```
data/cellar-cooldown.json
```

- [ ] **Step 6: Lint and commit**

Run: `npm run lint`
Expected: no errors.

```bash
git add lib/cellarHttp.js tests/lib/cellarHttp.test.js .gitignore
git commit -m "feat: paced gateway with persisted block cooldown for comedycellar.com"
```

---

### Task 3: Send every outbound call through the gateway

**Files:**
- Modify: `lib/ComedyCellarAPIClient.js`
- Modify: `comprehensive-scraper.js`
- Modify: `scraper/reservation.js`
- Modify: `tests/ComedyCellarAPIClient.test.js`, `tests/comprehensiveScraper.test.js`, `tests/scraper.metadata.test.js`

**Interfaces:**
- Consumes: `cellarHttp.request(send, { expect })`, `cellarHttp.isBlockedError(error)`, `cellarHttp.USER_AGENT` from Task 2.
- Produces: `ComedyCellarAPIClient#getShowsForDate`, `Scraper#fetchShowsFromApi`, `#attachHtmlDetails`, `#scrapeVenueDate` and `markAlmostSoldOutFromReservation` reject with the block error instead of swallowing it. `scrapeAllUpcomingShows` still resolves; on a block its `failedDates` holds the blocked date and every date not yet fetched.

- [ ] **Step 1: Add the pass-through gateway mock to the three test files**

These suites mock axios directly. The mock below keeps their axios assertions valid and keeps the real gateway (pacing, cooldown file) out of them. Add it next to the other `jest.mock` calls in `tests/comprehensiveScraper.test.js` and `tests/scraper.metadata.test.js`:

```js
jest.mock('../lib/cellarHttp', () => ({
    USER_AGENT: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36',
    request: jest.fn(send => send()),
    isBlockedError: error => Boolean(error && error.isCellarBlocked)
}));
```

In `tests/ComedyCellarAPIClient.test.js`, add the same block as the first statement of the file (before `const ComedyCellarAPIClient = require(...)`), and add `const cellarHttp = require('../lib/cellarHttp');` after it. If the file does not already have `const axios = require('axios');` at the top, the existing tests obtain it elsewhere; leave that as is.

In `tests/comprehensiveScraper.test.js` also add `const cellarHttp = require('../lib/cellarHttp');` below the existing requires, and delete `delayMs: 50,` from the config mock. In `tests/scraper.window.test.js` delete `delayMs: 0` (and the trailing comma on the line above it).

- [ ] **Step 2: Remove the obsolete limiter tests and write the new failing tests**

In `tests/ComedyCellarAPIClient.test.js`:

- Delete the whole `describe('Rate Limiting', ...)` block (three tests).
- Delete the test `'rate limiter spaces concurrent callers instead of releasing them together'`.
- In `'concurrent requests share one session bootstrap and send only name=value cookies'`, delete the line `client.enforceRateLimit = jest.fn().mockResolvedValue();`.
- Add inside `describe('ComedyCellarAPIClient concurrency and fallback bookkeeping', ...)`:

```js
    test('a block propagates instead of reading as "fall back to HTML"', async () => {
        const blocked = Object.assign(new Error('blocked'), { isCellarBlocked: true });
        cellarHttp.request.mockRejectedValueOnce(blocked);

        await expect(client.getShowsForDate('2099-01-01')).rejects.toBe(blocked);
        expect(client.apiStats.failedRequests).toBe(0);
        expect(client.fallbackOptimizer.lastFallbackTime).toBeNull();
    });

    test('every API call goes through the gateway and JSON calls say so', async () => {
        jest.spyOn(axios, 'create').mockImplementation(() => ({
            defaults: { headers: {} },
            get: jest.fn(async () => ({ headers: {} })),
            post: jest.fn(async (url, body) => (url === '/header'
                ? { status: 200, data: { data: { header: 'token' } } }
                : { status: 200, data: { message: 'Ok', data: { showInfo: { date: body.date, shows: [] } } } }))
        }));
        cellarHttp.request.mockClear();

        await client.getShowsForDate('2099-01-01');

        expect(cellarHttp.request.mock.calls.map(call => call[1])).toEqual([
            undefined,
            { expect: 'json' },
            { expect: 'json' }
        ]);
    });
```

In `tests/comprehensiveScraper.test.js`, add to `describe('fetchShowsFromApi', ...)`:

```js
        test('rethrows a block from the API client', async () => {
            const blocked = Object.assign(new Error('blocked'), { isCellarBlocked: true });
            mockGetShowsForDate.mockRejectedValue(blocked);

            await expect(scraper.fetchShowsFromApi('2026-08-03')).rejects.toBe(blocked);
        });
```

to `describe('attachHtmlDetails', ...)`:

```js
        test('rethrows a block rather than returning half-merged API data', async () => {
            const blocked = Object.assign(new Error('blocked'), { isCellarBlocked: true });
            scraper.scrapeVenueDate = jest.fn().mockRejectedValue(blocked);

            await expect(scraper.attachHtmlDetails([{ id: 1 }], '2026-08-03')).rejects.toBe(blocked);
        });
```

to `describe('scrapeVenueDate', ...)`:

```js
        test('rethrows a block even when not asked to throw', async () => {
            const blocked = Object.assign(new Error('blocked'), { isCellarBlocked: true });
            cellarHttp.request.mockRejectedValueOnce(blocked);

            await expect(scraper.scrapeVenueDate('newyork', '2026-08-03')).rejects.toBe(blocked);
        });

        test('sends the lineup request through the gateway as JSON', async () => {
            axios.post.mockResolvedValue({ data: {} });
            cellarHttp.request.mockClear();

            await scraper.scrapeVenueDate('newyork', '2026-08-03');

            expect(cellarHttp.request).toHaveBeenCalledWith(expect.any(Function), { expect: 'json' });
        });
```

and to `describe('scrapeAllUpcomingShows', ...)` (the mocked config there has `daysAhead: 2, concurrency: 1`, so the window is three dates):

```js
        test('a block stops the scrape, skips the HTML fallback and fails every remaining date', async () => {
            const blocked = Object.assign(new Error('blocked'), { isCellarBlocked: true });
            scraper.fetchShowsFromApi = jest.fn().mockRejectedValue(blocked);
            scraper.scrapeVenueDate = jest.fn(async () => []);

            const result = await scraper.scrapeAllUpcomingShows(2);

            expect(scraper.fetchShowsFromApi).toHaveBeenCalledTimes(1);
            expect(scraper.scrapeVenueDate).not.toHaveBeenCalled();
            expect(result.shows).toEqual([]);
            expect(result.failedDates).toHaveLength(3);
        });
```

- [ ] **Step 3: Run and watch the new tests fail**

Run: `npm test -- tests/ComedyCellarAPIClient.test.js tests/comprehensiveScraper.test.js`
Expected: the six new tests FAIL (block swallowed, gateway not called); existing tests pass.

- [ ] **Step 4: Rewire `lib/ComedyCellarAPIClient.js`**

1. Add below the existing requires: `const cellarHttp = require('./cellarHttp');`
2. In `this.headers`, replace the `'User-Agent': 'Mozilla/5.0 ...'` line with `'User-Agent': cellarHttp.USER_AGENT,`.
3. In the constructor, delete the `this.rateLimiter = { ... };` object and change the comment above it to `// Circuit breaker`.
4. In `getShowsForDate`, delete:

```js
            // Enforce rate limiting
            await this.enforceRateLimit();
```

5. Replace the header-token call and delete the delay after it:

```js
            const headerResponse = await cellarHttp.request(() => session.post('/header', {}), { expect: 'json' });
```

Delete these two lines:

```js
            // Add delay between header and getShows requests
            await new Promise(resolve => setTimeout(resolve, 500 + Math.random() * 1000));
```

6. Replace the shows call:

```js
            const response = await cellarHttp.request(() => session.post('/getShows', requestBody, {
                headers: enhancedHeaders,
                validateStatus: function (status) {
                    return status < 500;
                }
            }), { expect: 'json' });
```

7. Delete all three `this.updateRateLimitDelay(...)` calls and reword their comments from `// Update rate limiting and circuit breaker on success/failure` to `// Update circuit breaker on success/failure`.
8. Make the block the first thing the `catch (error)` of `getShowsForDate` checks:

```js
        } catch (error) {
            // A block is not an API failure to route around: the HTML endpoint is the same host
            if (cellarHttp.isBlockedError(error)) throw error;
            if (error.response && error.response.status === 500 && retryCount < maxRetries) {
```

9. In `establishSession`: change the doc line `Never rejects.` to `Rejects only when the gateway reports a block.`, then:

```js
            const sessionResponse = await cellarHttp.request(
                () => session.get('https://www.comedycellar.com/reservations-newyork/')
            );
```

Delete:

```js
            // Add human-like delay
            await new Promise(resolve => setTimeout(resolve, 1000 + Math.random() * 2000));
```

and make its catch:

```js
        } catch (error) {
            if (cellarHttp.isBlockedError(error)) throw error;
            logger.warn('Session establishment failed:', error.message);
        }
```

10. Delete the methods `enforceRateLimit` and `updateRateLimitDelay` and the `// Rate limiting methods` comment.
11. Run `grep -n "rateLimiter\|RateLimit" lib/ComedyCellarAPIClient.js`. If any line remains (for example a stats getter reporting `this.rateLimiter`), delete that property or method and any test of it. Expected after cleanup: no output.

- [ ] **Step 5: Rewire `comprehensive-scraper.js`**

1. Add `const cellarHttp = require('./lib/cellarHttp');` below the `ComedyCellarAPIClient` require. In the fallback `config` object delete `delayMs: 100,`.
2. Replace everything from the comment `// Optimized bounded concurrency runner with adaptive rate limiting` through `await Promise.all(workers);` with:

```js
            // Bounded concurrency. Pacing and block detection live in lib/cellarHttp, so the
            // workers only bound how many dates are in flight at once.
            const limit = Math.max(1, Math.min(Number(config.scraping.concurrency || 5), 10));
            let idx = 0;
            let blocked = false;

            const runWorker = async () => {
                while (idx < dates.length && !blocked) {
                    // Check if we should stop before picking a new date
                    if (idx < dates.length && shouldAbort(dates[idx])) {
                        logger.debug(`Stopping scraper: No shows found for ${MAX_EMPTY_DAYS} days after last confirmed show.`);
                        idx = dates.length;
                        break;
                    }

                    const current = idx++;
                    const date = dates[current];

                    if (!date) break;

                    try {
                        let shows = await this.fetchShowsFromApi(date);
                        if (!shows || shows.length === 0) {
                            logger.debug(`API returned no shows for ${date}, falling back to HTML scraping.`);
                            shows = await this.scrapeVenueDate('newyork', date, { throwOnError: true });
                        }
                        if (shows && shows.length > 0) {
                            logger.debug(`${date}: ${shows.length} shows collected.`);
                            allShows.push(...shows);

                            const showDate = new Date(date);
                            if (showDate > lastDateWithShows) {
                                lastDateWithShows = showDate;
                            }
                        }
                    } catch (error) {
                        failedDates.add(date);
                        if (cellarHttp.isBlockedError(error)) {
                            if (!blocked) logger.warn(`Blocked by comedycellar.com on ${date}; abandoning this scrape`);
                            blocked = true;
                            break;
                        }
                        logger.warn(`Error collecting shows for ${date}: ${error.message}`);
                    }
                }
            };

            const workers = Array.from({ length: limit }, () => runWorker());
            await Promise.all(workers);

            // Dates never reached count as failed, so callers keep their previous lineups
            if (blocked) dates.slice(idx).forEach((date) => failedDates.add(date));
```

3. In `fetchShowsFromApi`, make the catch:

```js
        } catch (error) {
            if (cellarHttp.isBlockedError(error)) throw error;
            logger.warn(`API fetch failed for ${date}: ${error.message}`);
            return null;
        }
```

4. In `attachHtmlDetails`, make the catch:

```js
        } catch (error) {
            if (cellarHttp.isBlockedError(error)) throw error;
            logger.warn(`Failed to merge HTML details for ${date}: ${error.message}`);
            return apiShows;
        }
```

5. In `scrapeVenueDate`, wrap the request and use the shared User-Agent:

```js
            const response = await cellarHttp.request(() => axios.post(
                this.apiUrl,
                `action=cc_get_shows&json=${JSON.stringify({ date, venue: venueCode, type: 'lineup' })}`,
                {
                    headers: {
                        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
                        'User-Agent': cellarHttp.USER_AGENT,
                        Referer: 'https://www.comedycellar.com/new-york-line-up/'
                    },
                    timeout: 10000
                }
            ), { expect: 'json' });
```

and make its catch:

```js
        } catch (error) {
            if (cellarHttp.isBlockedError(error)) throw error;
            logger.warn(`Error scraping venue ${venueCode} on ${date}: ${error.message}`);
            if (options.throwOnError) throw error;
            return [];
        }
```

- [ ] **Step 6: Rewire `scraper/reservation.js`**

Add `const cellarHttp = require('../lib/cellarHttp');` below the logger lines. Replace the request:

```js
            const res = await cellarHttp.request(() => axios.get(url, {
                headers: {
                    'User-Agent': cellarHttp.USER_AGENT,
                    Referer: 'https://www.comedycellar.com/reservations-newyork/'
                },
                timeout: 8000,
                validateStatus: (s) => s < 500
            }));
```

Delete both `await delay(150);` and `await delay(200);` and the `const delay = ...` line (the gateway paces). Make the catch:

```js
        } catch (error) {
            // Stop probing show pages the moment the Cellar blocks us
            if (cellarHttp.isBlockedError(error)) throw error;
            logger.debug(`Reservation enrichment error: ${error.message}`);
        }
```

Add to the `markAlmostSoldOutFromReservation` tests in `tests/scraper.metadata.test.js` (inside the `describe` that already exercises `axios.get`; add `const cellarHttp = require('../lib/cellarHttp');` at the top of the file):

```js
        test('a block stops the enrichment loop and propagates', async () => {
            const blocked = Object.assign(new Error('blocked'), { isCellarBlocked: true });
            cellarHttp.request.mockRejectedValueOnce(blocked);
            const shows = [
                { reservationUrl: 'https://www.comedycellar.com/reservations-newyork/?showid=1' },
                { reservationUrl: 'https://www.comedycellar.com/reservations-newyork/?showid=2' }
            ];
            cellarHttp.request.mockClear();

            await expect(markAlmostSoldOutFromReservation(shows)).rejects.toBe(blocked);
            expect(cellarHttp.request).toHaveBeenCalledTimes(1);
        });
```

If `markAlmostSoldOutFromReservation` is imported under a different name in that file, use that name.

- [ ] **Step 7: Run the affected suites**

Run: `npm test -- tests/ComedyCellarAPIClient.test.js tests/comprehensiveScraper.test.js tests/scraper.metadata.test.js tests/scraper.window.test.js`
Expected: PASS. If an existing test fails because it asserted a removed delay or `rateLimiter`, delete that assertion; do not restore the removed code.

- [ ] **Step 8: Confirm nothing else talks to the Cellar directly**

Run: `grep -rn "axios\.\(get\|post\|request\)\|session\.\(get\|post\)" lib comprehensive-scraper.js scraper services scripts routes`
Expected: every hit that targets comedycellar.com sits inside a `cellarHttp.request(() => ...)` call. Wrap any that does not, the same way as above.

- [ ] **Step 9: Lint and commit**

Run: `npm run lint`
Expected: no errors.

```bash
git add lib/ComedyCellarAPIClient.js comprehensive-scraper.js scraper/reservation.js tests
git commit -m "feat: route all comedycellar.com requests through the gateway; abort scrape on block"
```

---

### Task 4: Skip refreshes during a cooldown and expose the state

**Files:**
- Modify: `services/LineupService.js`
- Modify: `routes/api.js`
- Modify: `tests/services/LineupService.tiers.test.js`, `tests/services/LineupService.test.js`, `tests/integration/api.test.js`

**Interfaces:**
- Consumes: `cellarHttp.getCooldown()` → `{ active, until, level, reason }` from Task 2.
- Produces: `LineupService#refreshLineup()` resolves `null` without scraping while a cooldown is active; `LineupService#getStats()` gains `outbound: { cooldown }`; `POST /api/refresh` answers `503 { error, until }` with a `Retry-After` header while a cooldown is active.

- [ ] **Step 1: Write the failing tests**

In both `tests/services/LineupService.tiers.test.js` and `tests/services/LineupService.test.js`, add next to the other `jest.mock` calls:

```js
jest.mock('../../lib/cellarHttp', () => ({
    getCooldown: jest.fn(() => ({ active: false, until: null, level: 0, reason: null }))
}));
```

At the end of `tests/services/LineupService.tiers.test.js` add:

```js
describe('cooldown', () => {
    const cellarHttp = require('../../lib/cellarHttp');
    const cooldown = { active: true, until: '2099-01-01T00:00:00.000Z', level: 1, reason: 'HTTP 429' };

    test('a refresh during a cooldown does not scrape and leaves state untouched', async () => {
        const service = new LineupService({});
        await service.stateLoaded;
        const before = { shows: [{ date: '2099-01-01', time: '8:00 pm', location: 'MacDougal Street' }] };
        service.state.data = before;
        service.scraper.scrapeAllUpcomingShows = jest.fn();
        cellarHttp.getCooldown.mockReturnValueOnce(cooldown);

        await expect(service.refreshLineup({ startOffset: 0, daysAhead: 3 })).resolves.toBeNull();

        expect(service.scraper.scrapeAllUpcomingShows).not.toHaveBeenCalled();
        expect(service.state.data).toBe(before);
        expect(service.pendingRefreshes.size).toBe(0);
    });

    test('getStats reports the cooldown', () => {
        const service = new LineupService({});
        cellarHttp.getCooldown.mockReturnValueOnce(cooldown);

        expect(service.getStats().outbound).toEqual({ cooldown });
    });
});
```

In `tests/integration/api.test.js`, add below the logger mock:

```js
jest.mock('../../lib/cellarHttp', () => ({
    getCooldown: jest.fn(() => ({ active: false, until: null, level: 0, reason: null }))
}));
```

and inside `describe('POST /api/refresh', ...)`:

```js
        test('answers 503 with the cooldown end while the Cellar is blocking us', async () => {
            const cellarHttp = require('../../lib/cellarHttp');
            cellarHttp.getCooldown.mockReturnValueOnce({
                active: true, until: '2099-01-01T00:00:00.000Z', level: 1, reason: 'HTTP 429'
            });

            const response = await request(app)
                .post('/api/refresh')
                .set('X-Admin-API-Key', 'refresh-admin-secret')
                .expect(503);

            expect(response.body).toHaveProperty('until', '2099-01-01T00:00:00.000Z');
            expect(Number(response.headers['retry-after'])).toBeGreaterThan(0);
            expect(mockLineupService.refreshLineup).not.toHaveBeenCalled();
        });
```

- [ ] **Step 2: Run and watch them fail**

Run: `npm test -- tests/services/LineupService.tiers.test.js tests/integration/api.test.js`
Expected: the three new tests FAIL (scraper called, `outbound` undefined, 200 instead of 503).

- [ ] **Step 3: Implement in `services/LineupService.js`**

Add below the `ComedyCellarAPIClient` require: `const cellarHttp = require('../lib/cellarHttp');`

In `refreshLineup`, directly after the `const label = ...` line:

```js
        // While the Cellar is blocking us every request would fail fast anyway. Skipping here
        // keeps it to one log line per tick and leaves state exactly as it was.
        const cooldown = cellarHttp.getCooldown();
        if (cooldown.active) {
            logger.warn(`Skipping refresh (${label}): comedycellar.com cooldown until ${cooldown.until}`);
            return null;
        }
```

In `getStats`, add a property after `pricingStats` and a matching `@returns {Object} returns.outbound - Cooldown state for requests to comedycellar.com` line in its JSDoc:

```js
            outbound: {
                cooldown: cellarHttp.getCooldown()
            }
```

- [ ] **Step 4: Implement in `routes/api.js`**

Add with the other requires: `const cellarHttp = require('../lib/cellarHttp');`

In the `POST /refresh` handler, directly before `logger.info('Manual data refresh triggered via API');`:

```js
        const cooldown = cellarHttp.getCooldown();
        if (cooldown.active) {
            const retryAfterSeconds = Math.max(1, Math.ceil((Date.parse(cooldown.until) - Date.now()) / 1000));
            res.set('Retry-After', String(retryAfterSeconds));
            return res.status(503).json({
                error: 'Refresh paused: comedycellar.com is rate-limiting us',
                until: cooldown.until
            });
        }
```

- [ ] **Step 5: Run the full suite**

Run: `npm test`
Expected: PASS. A failure in another suite that deep-compares `getStats()` output means that expectation needs the new `outbound` key; add it there.

- [ ] **Step 6: Lint and commit**

Run: `npm run lint`

```bash
git add services/LineupService.js routes/api.js tests
git commit -m "feat: skip refreshes during a Cellar cooldown and report it in stats"
```

---

### Task 5: Pages build copies the droplet's lineup; docs

**Files:**
- Create: `scripts/fetch-droplet-lineup.js`
- Create: `tests/fetchDropletLineup.test.js`
- Modify: `.github/workflows/deploy-optimized.yml`
- Modify: `CLAUDE.md`, `deploy/README.md`

**Interfaces:**
- Produces: `isFreshLineup(data, now?, maxAgeMs?)` → boolean; the script exits 0 after writing `public/lineup.json` and `public/lineup.json.gz`, non-zero otherwise.

- [ ] **Step 1: Write the failing test**

Create `tests/fetchDropletLineup.test.js`:

```js
const { isFreshLineup, MAX_AGE_MS } = require('../scripts/fetch-droplet-lineup');

describe('isFreshLineup', () => {
    const now = Date.parse('2026-10-04T12:00:00.000Z');
    const shows = [{ date: '2026-10-05', time: '8:00 pm' }];
    const at = (ageMs) => new Date(now - ageMs).toISOString();

    test('accepts a non-empty lineup updated within the limit', () => {
        expect(isFreshLineup({ shows, lastUpdated: at(60 * 1000) }, now)).toBe(true);
        expect(isFreshLineup({ shows, lastUpdated: at(MAX_AGE_MS - 1) }, now)).toBe(true);
    });

    test('rejects a stale lineup', () => {
        expect(isFreshLineup({ shows, lastUpdated: at(MAX_AGE_MS) }, now)).toBe(false);
    });

    test.each([
        ['null', null],
        ['an error page parsed as a string', '<html></html>'],
        ['no shows key', { lastUpdated: at(0) }],
        ['an empty show list', { shows: [], lastUpdated: at(0) }],
        ['no timestamp', { shows }],
        ['an unparseable timestamp', { shows, lastUpdated: 'yesterday' }]
    ])('rejects %s', (_name, data) => {
        expect(isFreshLineup(data, now)).toBe(false);
    });
});
```

- [ ] **Step 2: Run and watch it fail**

Run: `npm test -- tests/fetchDropletLineup.test.js`
Expected: FAIL with "Cannot find module '../scripts/fetch-droplet-lineup'".

- [ ] **Step 3: Write the script**

Create `scripts/fetch-droplet-lineup.js`:

```js
/*
 * Copy the droplet's lineup.json for the GitHub Pages build.
 *
 * The droplet already scrapes comedycellar.com on a schedule and mirrors the result to
 * /lineup.json, so the Pages build has no reason to scrape as well. Exits non-zero when
 * the droplet is unreachable or its data is stale; the workflow then falls back to
 * scripts/build-lineup.js.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const MAX_AGE_MS = 6 * 60 * 60 * 1000;
const DEFAULT_URL = 'https://ccscraper.littlebrain.one/lineup.json';

/**
 * @param {*} data - Parsed lineup.json
 * @param {number} [now] - Epoch ms
 * @param {number} [maxAgeMs]
 * @returns {boolean} Whether the lineup has shows and was updated recently enough
 */
function isFreshLineup(data, now = Date.now(), maxAgeMs = MAX_AGE_MS) {
    if (!data || !Array.isArray(data.shows) || data.shows.length === 0) return false;
    const updated = Date.parse(data.lastUpdated);
    return Number.isFinite(updated) && now - updated < maxAgeMs;
}

async function main() {
    const url = process.env.DROPLET_LINEUP_URL || DEFAULT_URL;
    const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const body = await response.text();
    if (!isFreshLineup(JSON.parse(body))) throw new Error('lineup is empty or stale');

    const outFile = path.join(__dirname, '..', 'public', 'lineup.json');
    fs.writeFileSync(outFile, body);
    fs.writeFileSync(`${outFile}.gz`, zlib.gzipSync(body, { level: 9 }));
    console.log(`Copied ${url} to ${outFile} (${body.length} bytes)`);
}

if (require.main === module) {
    main().catch((error) => {
        console.error(`Droplet lineup unavailable: ${error.message}`);
        process.exit(1);
    });
}

module.exports = { isFreshLineup, MAX_AGE_MS };
```

- [ ] **Step 4: Run the test**

Run: `npm test -- tests/fetchDropletLineup.test.js`
Expected: PASS.

- [ ] **Step 5: Change the workflow**

In `.github/workflows/deploy-optimized.yml`, replace the step

```yaml
      - name: Build static lineup JSON
        env:
          DAYS_AHEAD: 365
        run: node scripts/build-lineup.js
```

with

```yaml
      - name: Copy lineup from the droplet
        id: droplet
        continue-on-error: true
        run: node scripts/fetch-droplet-lineup.js

      # Only scrape comedycellar.com from Actions when the droplet is down or stale
      - name: Build static lineup JSON (fallback scrape)
        if: steps.droplet.outcome != 'success'
        env:
          DAYS_AHEAD: 60
        run: node scripts/build-lineup.js
```

Keep the indentation of the surrounding steps. Then check the file still parses:

Run: `node -e "require('js-yaml')" 2>/dev/null && node -e "require('js-yaml').load(require('fs').readFileSync('.github/workflows/deploy-optimized.yml','utf8'))" || ruby -ryaml -e "YAML.load_file('.github/workflows/deploy-optimized.yml')"`
Expected: no output, exit 0.

- [ ] **Step 6: Update the docs**

In `CLAUDE.md`:

- Data-flow item 1: replace "Bounded concurrency with adaptive delay/backoff" with "Bounded concurrency; every request goes through `lib/cellarHttp.js`, which spaces them (`SCRAPE_MIN_GAP_MS`, default 1 s) and, on a 429/403/HTML challenge page, opens a cooldown (Retry-After, else 15 min → 1 h → 6 h) persisted to `data/cellar-cooldown.json`. A blocked scrape aborts and reports the unfetched dates in `failedDates`".
- Tier table: mid row cron becomes `` `7 */2 * * *` ``.
- Tiered-refresh mechanics list: add "- While a cooldown is active `refreshLineup()` returns without scraping and `POST /api/refresh` answers 503; `/api/stats` shows it under `outbound.cooldown`. **Never call axios against comedycellar.com directly** — wrap it in `cellarHttp.request()`."
- Deployment: `SCRAPE_DAYS_AHEAD=30` becomes `SCRAPE_DAYS_AHEAD=60`; in the GitHub Pages bullet replace "rebuilds `lineup.json` (365 days) every 2 hours" with "every 2 hours copies the droplet's `lineup.json` (falling back to its own 60-day scrape only when the droplet is unreachable or over 6 hours stale)".
- Configuration key vars: add `SCRAPE_MIN_GAP_MS`.

In `deploy/README.md`, change `SCRAPE_DAYS_AHEAD=30` to `SCRAPE_DAYS_AHEAD=60`.

- [ ] **Step 7: Full check and commit**

Run: `npm run lint && npm test`
Expected: PASS.

```bash
git add scripts/fetch-droplet-lineup.js tests/fetchDropletLineup.test.js .github/workflows/deploy-optimized.yml CLAUDE.md deploy/README.md
git commit -m "feat: Pages build copies the droplet lineup instead of scraping; docs"
```

---

## After merge (manual, on the droplet)

1. Deploy (`npm run deploy`).
2. Edit `/etc/comedy-cellar.env`: set `SCRAPE_DAYS_AHEAD=60`, remove `SCRAPE_DELAY_MS` if present, then restart the app container.
3. Check `https://ccscraper.littlebrain.one/api/stats` shows `outbound.cooldown.active: false`.
4. Watch the next scheduled Pages run: the "Copy lineup from the droplet" step should succeed and the fallback step should be skipped.
