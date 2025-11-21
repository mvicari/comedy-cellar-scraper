let logger;
try {
    logger = require('../utils/logger').child('Scraper:Dedupe');
} catch (error) {
    logger = {
        debug: console.debug || console.log,
        info: console.info || console.log,
        warn: console.warn,
        error: console.error
    };
}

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
