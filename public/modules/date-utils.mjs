/**
 * Parse YYYY-MM-DD using local date parts to avoid UTC day shifts.
 * @param {string} ymd - Date string
 * @returns {Date|null} Parsed local date or null
 */
export function safeParseYMD(ymd) {
    const value = String(ymd || '').trim();
    const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return null;

    const year = Number(match[1]);
    const month = Number(match[2]) - 1;
    const day = Number(match[3]);
    const date = new Date(year, month, day);

    if (date.getFullYear() !== year || date.getMonth() !== month || date.getDate() !== day) return null;
    return date;
}

/**
 * Format a Date as YYYY-MM-DD using local date parts.
 * @param {Date} date - Date to format
 * @returns {string} Local date string
 */
export function toLocalYMD(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

/**
 * Format a YYYY-MM-DD string as a compact local label.
 * @param {string} ymd - Date string
 * @returns {string} Compact label
 */
export function formatDateLabel(ymd) {
    const date = safeParseYMD(ymd);
    if (!date) return ymd;
    const weekday = date.toLocaleDateString(undefined, { weekday: 'short' });
    return `${weekday} ${date.getMonth() + 1}/${date.getDate()}`;
}

export function todayYMD(now = new Date()) {
    return toLocalYMD(new Date(now));
}

export function tomorrowYMD(now = new Date()) {
    const date = new Date(now);
    date.setDate(date.getDate() + 1);
    return toLocalYMD(date);
}

/**
 * Return the upcoming Friday, Saturday, and Sunday, including today if applicable.
 * @param {Date} now - Starting date
 * @returns {Set<string>} Weekend dates
 */
export function weekendYMDs(now = new Date()) {
    const dates = new Set();
    const date = new Date(now);

    for (let offset = 0; offset < 7; offset++) {
        const day = date.getDay();
        if (day === 5 || day === 6 || day === 0) dates.add(toLocalYMD(date));
        if (day === 0 && dates.size) break;
        date.setDate(date.getDate() + 1);
    }

    return dates;
}
