/*
 * Copy the droplet's lineup.json for the GitHub Pages build.
 *
 * The droplet already scrapes comedycellar.com on a schedule and mirrors the result to
 * /lineup.json, so the Pages build has no reason to scrape as well. Exits non-zero when
 * the droplet is unreachable or its data is stale; the workflow then falls back to
 * scripts/build-lineup.js. While the droplet reports a comedycellar.com cooldown it has
 * stopped refreshing on purpose, so its lineup is accepted at any age: scraping from
 * Actions at that moment would defeat the cooldown.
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

/**
 * @param {*} data - Parsed lineup.json
 * @param {Object} [options]
 * @param {boolean} [options.cooldownActive] - The droplet is paused by a comedycellar.com block
 * @param {number} [options.now] - Epoch ms
 * @returns {boolean} Whether the lineup can be published: fresh, or any non-empty one during a cooldown
 */
function isUsableLineup(data, { cooldownActive = false, now = Date.now() } = {}) {
    if (cooldownActive) return Boolean(data) && Array.isArray(data.shows) && data.shows.length > 0;
    return isFreshLineup(data, now);
}

/**
 * Ask the droplet whether it is in a cooldown. Any failure counts as "no cooldown".
 * @param {string} lineupUrl
 * @returns {Promise<boolean>}
 */
async function fetchCooldownActive(lineupUrl) {
    try {
        const statsUrl = new URL('/api/stats', lineupUrl);
        const response = await fetch(statsUrl, { signal: AbortSignal.timeout(10000) });
        if (!response.ok) return false;
        const stats = await response.json();
        return stats?.outbound?.cooldown?.active === true;
    } catch (error) {
        return false;
    }
}

async function main() {
    const url = process.env.DROPLET_LINEUP_URL || DEFAULT_URL;
    const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const body = await response.text();
    const data = JSON.parse(body);
    const cooldownActive = await fetchCooldownActive(url);
    if (!isUsableLineup(data, { cooldownActive })) throw new Error('lineup is empty or stale');
    if (cooldownActive && !isFreshLineup(data)) {
        console.log('Droplet is in a comedycellar.com cooldown; accepting its stale lineup');
    }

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

module.exports = { isFreshLineup, isUsableLineup, MAX_AGE_MS };
