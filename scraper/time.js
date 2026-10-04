// Time utilities for the scraper
const { createLogger } = require('../utils/logger-factory');

const logger = createLogger('Scraper:Time');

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
 * Normalize show times by rounding minor minute variations to :00
 * For example, "7:02 pm" becomes "7:00 pm" (common website display quirk)
 * NOTE: We don't normalize :01 times as these are used to distinguish special shows
 */
function normalizeShowTime(time) {
    try {
        if (!time || typeof time !== 'string') return time;

        const match = time.trim().match(/(\d{1,2}):(\d{2})\s*([ap]m)/i);
        if (!match) return time; // Return unchanged if no minutes found

        const hours = match[1];
        const minutes = parseInt(match[2], 10);
        const ampm = match[3];

        // Normalize minor minute variations (01-04 minutes) to :00
        // Users confirmed we should normalize 1-4 down to 00
        if (minutes >= 1 && minutes <= 4) {
            const normalized = `${hours}:00 ${ampm}`;
            logger.debug(`Normalized show time: "${time}" -> "${normalized}"`);
            return normalized;
        }

        return time; // Return unchanged for :01 times and other minute values
    } catch (error) {
        logger.warn(`Error normalizing time '${time}': ${error.message}`);
        return time;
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

/**
 * Add calendar days to a YYYY-MM-DD string. Pure date arithmetic (no clock, no
 * timezone), so it cannot skip or repeat a day across a DST transition.
 * @param {string} ymd
 * @param {number} days
 * @returns {string}
 */
function addDaysToYMD(ymd, days) {
    const [y, m, d] = ymd.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

module.exports = {
    addDaysToYMD,
    convertTo24Hour,
    isAfterMidnight,
    compareShowTimes,
    normalizeShowTime
};
