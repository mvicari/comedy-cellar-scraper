// Time utilities for the scraper

// Load logger with fallback to console to avoid hard dependency
let logger;
try {
    logger = require('../utils/logger').child('Scraper:Time');
} catch (error) {
    logger = {
        debug: console.debug || console.log,
        info: console.info || console.log,
        warn: console.warn,
        error: console.error
    };
}

/**
 * Convert various 12h formats to 24h format (HH:mm:ss)
 * Accepts: "1:00 AM", "1AM", "1 AM", "1:00AM"
 */
function convertTo24Hour(time12h) {
    try {
        const match = time12h && String(time12h).match(/(\d{1,2}):?(\d{0,2})\s*(am|pm)/i);
        if (!match) {
            logger.debug(`Could not parse time format: ${time12h}`);
            return null;
        }

        let hours = parseInt(match[1]);
        const minutes = match[2] || '00';
        const ampm = match[3].toLowerCase();

        if (ampm === 'pm' && hours < 12) {
            hours += 12;
        } else if (ampm === 'am' && hours === 12) { // Midnight case
            hours = 0;
        }

        return `${hours.toString().padStart(2, '0')}:${minutes.padStart(2, '0')}:00`;
    } catch (error) {
        logger.warn(`Error converting time '${time12h}': ${error.message}`);
        return null;
    }
}

/**
 * Whether a 12h time is after midnight (00:00–05:59)
 */
function isAfterMidnight(time12h) {
    try {
        const match = time12h && String(time12h).match(/(\d{1,2}):(\d{2})\s*(am|pm)/i);
        if (!match) return false;

        let hours = parseInt(match[1]);
        const ampm = match[3].toLowerCase();

        if (ampm === 'am') {
            if (hours === 12) hours = 0; // 12 AM = 00:00
            return hours >= 0 && hours <= 5;
        }
        return false;
    } catch (error) {
        logger.warn(`Error checking if time '${time12h}' is after midnight: ${error.message}`);
        return false;
    }
}

/**
 * Compare two show times using display-order logic
 * After-midnight shows (00:00–05:59) sort to end of the day.
 */
function compareShowTimes(timeA, timeB) {
    const time24A = convertTo24Hour(timeA);
    const time24B = convertTo24Hour(timeB);
    if (!time24A || !time24B) return 0;

    let sortTimeA = time24A;
    let sortTimeB = time24B;

    if (time24A < '06:00:00') {
        const hours = parseInt(time24A.split(':')[0]) + 24;
        sortTimeA = hours.toString().padStart(2, '0') + time24A.substring(2);
    }
    if (time24B < '06:00:00') {
        const hours = parseInt(time24B.split(':')[0]) + 24;
        sortTimeB = hours.toString().padStart(2, '0') + time24B.substring(2);
    }

    return sortTimeA.localeCompare(sortTimeB);
}

module.exports = {
    convertTo24Hour,
    isAfterMidnight,
    compareShowTimes
};
