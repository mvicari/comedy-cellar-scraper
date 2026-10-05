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
            // A hand-edited or clock-skewed file must not silence the scraper indefinitely
            state = {
                until: Math.min(until, Date.now() + MAX_RETRY_AFTER_MS),
                level: saved.level,
                reason: saved.reason || null,
                since: saved.since || null
            };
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
    // Only a verified JSON answer proves the block is over; an untyped 200 could be a challenge page
    if (expect === 'json' && (!status || status < 400)) noteSuccess();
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
