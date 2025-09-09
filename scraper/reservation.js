// Best-effort enrichment by checking reservation pages for "Almost sold out"
let logger;
try {
    logger = require('../utils/logger').child('Scraper:Reservation');
} catch (error) {
    logger = {
        debug: console.debug || console.log,
        info: console.info || console.log,
        warn: console.warn,
        error: console.error
    };
}

async function markAlmostSoldOutFromReservation(shows) {
    const axios = require('axios');
    const cheerio = require('cheerio');
    const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    for (const show of shows) {
        try {
            if (show.almostSoldOut) continue;
            if (!show.reservationUrl) continue;
            const url = show.reservationUrl;
            if (!/showid=\d+/.test(url)) continue;
            const res = await axios.get(url, {
                headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36',
                    Referer: 'https://www.comedycellar.com/reservations-newyork/'
                },
                timeout: 8000,
                validateStatus: (s) => s < 500
            });
            if (!res || res.status !== 200 || !res.data) {
                await delay(150);
                continue;
            }
            const $$ = cheerio.load(res.data);
            let found = $$('#showtimes > li.selected > p.almost-sold-out').length > 0 || $$('.almost-sold-out').length > 0;
            if (!found) {
                const text = $$.text() || '';
                if (/almost\s*sold\s*out/i.test(text)) found = true;
            }
            if (found) show.almostSoldOut = true;
            await delay(200);
        } catch (error) {
            logger.debug(`Reservation enrichment error: ${error.message}`);
        }
    }
    return shows;
}

module.exports = { markAlmostSoldOutFromReservation };
