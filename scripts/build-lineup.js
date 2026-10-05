/*
 * Build static lineup JSON for GitHub Pages.
 * Runs the comprehensive scraper and writes public/lineup.json
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const ComedyCellarAPIClient = require('../lib/ComedyCellarAPIClient');
const cellarHttp = require('../lib/cellarHttp');

const apiClient = new ComedyCellarAPIClient();

async function enrichShowsWithAPI(shows) {
    if (!Array.isArray(shows) || !shows.length) return;
    const groups = new Map();
    for (const show of shows) {
        const date = show.displayDate || show.date;
        if (!date || !show || !show.reservationUrl) continue;
        const list = groups.get(date) || [];
        list.push(show);
        groups.set(date, list);
    }

    for (const [date, list] of groups.entries()) {
        try {
            const apiData = await apiClient.getShowsForDate(date);
            const apiShows = apiData && Array.isArray(apiData.shows) ? apiData.shows : [];
            if (!apiShows.length) continue;
            const apiShowsByUrl = new Map();
            for (const apiShow of apiShows) {
                const url = `https://www.comedycellar.com/reservations-newyork/?showid=${apiShow.id}`;
                apiShowsByUrl.set(url, apiShow);
            }
            for (const show of list) {
                const apiShow = apiShowsByUrl.get(show.reservationUrl);
                if (!apiShow) continue;
                if (apiShow.showTitle) {
                    show.showTitle = apiShow.showTitle;
                    show.isSpecialShow = true;
                } else if (!show.showTitle && apiShow.description) {
                    const desc = apiShow.description.replace(/^[\d:apm\s]+/i, '').trim();
                    if (desc && /special|taping|series|show|hour/i.test(desc)) {
                        show.showTitle = desc;
                        show.isSpecialShow = true;
                    }
                }
                if (apiShow.note) {
                    show.showDescription = apiShow.note;
                }
                if (!show.coverPrice && typeof apiShow.cover === 'number') {
                    show.coverPrice = `$${apiShow.cover}`;
                }
            }
        } catch (error) {
            // A block means every remaining date would fail too; stop and let the caller abort
            if (cellarHttp.isBlockedError(error)) throw error;
            console.warn(`Failed to enrich shows for ${date}: ${error.message}`);
        }
    }
}

// A blocked scrape returns the shows fetched so far instead of throwing, and a partial lineup
// must never be published, so any active cooldown aborts the build before a file is written.
function assertNotBlocked() {
    const cooldown = cellarHttp.getCooldown();
    if (cooldown.active) {
        throw new Error(`comedycellar.com blocked this run (${cooldown.reason}); nothing was written`);
    }
}

async function buildLineup() {
    const daysAhead = Number(process.env.DAYS_AHEAD || 365);
    const outFile = path.join(__dirname, '..', 'public', 'lineup.json');
    const Scraper = require('../comprehensive-scraper');
    const scraper = new Scraper();
    const data = await scraper.scrapeAllUpcomingShows(daysAhead);
    if (!data || !Array.isArray(data.shows)) throw new Error('No data from scraper');
    assertNotBlocked();
    await enrichShowsWithAPI(data.shows);
    assertNotBlocked();
    const jsonContent = JSON.stringify({
        shows: data.shows,
        totalShows: data.totalShows || data.shows.length,
        lastUpdated: data.lastUpdated || new Date().toISOString()
    }, null, 2);

    // Write regular JSON file
    fs.writeFileSync(outFile, jsonContent);
    console.log(`Wrote ${outFile} with ${data.shows.length} shows`);

    // Write gzipped version for smaller file size
    const gzFile = outFile + '.gz';
    const gzipped = zlib.gzipSync(jsonContent, { level: 9 });
    fs.writeFileSync(gzFile, gzipped);
    const savings = Math.round((1 - gzipped.length / jsonContent.length) * 100);
    console.log(`Wrote ${gzFile} (${savings}% smaller)`);
}

if (require.main === module) {
    buildLineup().catch((err) => {
        console.error('Failed to build lineup:', err.message);
        // If a prior lineup exists, keep it to avoid publishing empty data
        const outFile = path.join(__dirname, '..', 'public', 'lineup.json');
        if (!fs.existsSync(outFile)) {
            fs.writeFileSync(outFile, JSON.stringify({ shows: [], totalShows: 0, lastUpdated: null }, null, 2));
        }
        process.exitCode = 1;
    });
}

module.exports = { buildLineup, enrichShowsWithAPI };
