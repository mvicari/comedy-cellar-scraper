/*
 * Build static lineup JSON for GitHub Pages.
 * Runs the comprehensive scraper and writes public/lineup.json
 */
const fs = require('fs');
const path = require('path');

(async () => {
    try {
        const daysAhead = Number(process.env.DAYS_AHEAD || 30);
        const outFile = path.join(__dirname, '..', 'public', 'lineup.json');
        const Scraper = require('../comprehensive-scraper');
        const scraper = new Scraper();
        const data = await scraper.scrapeAllUpcomingShows(daysAhead);
        if (!data || !Array.isArray(data.shows)) throw new Error('No data from scraper');
        fs.writeFileSync(outFile, JSON.stringify({
            shows: data.shows,
            totalShows: data.totalShows || data.shows.length,
            lastUpdated: data.lastUpdated || new Date().toISOString()
        }, null, 2));
        console.log(`Wrote ${outFile} with ${data.shows.length} shows`);
    } catch (err) {
        console.error('Failed to build lineup:', err.message);
        // If a prior lineup exists, keep it to avoid publishing empty data
        const outFile = path.join(__dirname, '..', 'public', 'lineup.json');
        if (!fs.existsSync(outFile)) {
            fs.writeFileSync(outFile, JSON.stringify({ shows: [], totalShows: 0, lastUpdated: null }, null, 2));
        }
        // Do not fail the pipeline; subsequent diff step will likely detect no change
        process.exitCode = 0;
    }
})();
