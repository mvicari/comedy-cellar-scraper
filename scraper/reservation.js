// Best-effort enrichment by checking reservation pages for "Almost sold out"
const { createLogger } = require('../utils/logger-factory');

const logger = createLogger('Scraper:Reservation');
const cellarHttp = require('../lib/cellarHttp');

async function markAlmostSoldOutFromReservation(shows) {
    const axios = require('axios');
    const cheerio = require('cheerio');

    for (const show of shows) {
        try {
            if (show.almostSoldOut) continue;
            if (!show.reservationUrl) continue;
            const url = show.reservationUrl;
            if (!/showid=\d+/.test(url)) continue;
            const res = await cellarHttp.request(() => axios.get(url, {
                headers: {
                    'User-Agent': cellarHttp.USER_AGENT,
                    Referer: 'https://www.comedycellar.com/reservations-newyork/'
                },
                timeout: 8000,
                validateStatus: (s) => s < 500
            }));
            if (!res || res.status !== 200 || !res.data) {
                continue;
            }
            const $$ = cheerio.load(res.data);
            let found = $$('#showtimes > li.selected > p.almost-sold-out').length > 0 || $$('.almost-sold-out').length > 0;
            if (!found) {
                const text = $$.text() || '';
                if (/almost\s*sold\s*out/i.test(text)) found = true;
            }
            if (found) show.almostSoldOut = true;
        } catch (error) {
            // Stop probing show pages the moment the Cellar blocks us
            if (cellarHttp.isBlockedError(error)) throw error;
            logger.debug(`Reservation enrichment error: ${error.message}`);
        }
    }
    return shows;
}

module.exports = { markAlmostSoldOutFromReservation };
