const { createLogger } = require('../utils/logger-factory');

const logger = createLogger('Scraper:Dedupe');

function removeDuplicates(shows) {
    const seen = new Set();
    return (shows || []).filter((show) => {
        // Include roomId in the key to differentiate Fat Black Pussycat Bar vs Lounge
        const roomPart = show.roomId ? `-${show.roomId}` : '';
        const key = `${show.displayDate}-${show.time}-${show.location}-${show.cityCode}${roomPart}`;
        if (seen.has(key)) {
            logger.debug(`Removing duplicate: ${show.time} on ${show.displayDate} at ${show.location}${roomPart}`);
            return false;
        }
        seen.add(key);
        return true;
    });
}

module.exports = { removeDuplicates };
