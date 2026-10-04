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
