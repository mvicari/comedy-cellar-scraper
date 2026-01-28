/**
 * Shared venue constants used across the application
 * Centralizes venue mappings to avoid duplication
 */

// Venue code to display name mapping
const VENUE_NAMES = {
    macdougal: 'Comedy Cellar (MacDougal St)',
    fatblackpussycat: 'Fat Black Pussycat',
    villageunderground: 'Village Underground'
};

// Room mapping for API responses
const ROOM_MAPPING = {
    1: { name: 'Comedy Cellar (MacDougal St)', code: 'macdougal' },
    2: { name: 'Village Underground', code: 'villageunderground' },
    3: { name: 'Fat Black Pussycat (Bar)', code: 'fatblackpussycat', roomId: 'bar' },
    5: { name: 'Fat Black Pussycat (Lounge)', code: 'fatblackpussycat', roomId: 'lounge' }
};

// Venue display names with proper formatting
const VENUE_DISPLAY_NAMES = {
    macdougal: 'Comedy Cellar (MacDougal St)',
    fatblackpussycat: 'Fat Black Pussycat',
    villageunderground: 'Village Underground'
};

// Venue detection patterns for HTML parsing
const VENUE_PATTERNS = [
    { pattern: /\b(Comedy Cellar|MacDougal Street|MacDougal|main stage|main room|main|the cellar|cellar)\b/i, code: 'macdougal' },
    { pattern: /\b(Fat Black Pussycat|Fat Black|FBPC)\b/i, code: 'fatblackpussycat' },
    { pattern: /\b(Village Underground|Village)\b/i, code: 'villageunderground' }
];

/**
 * Get venue code from venue name/text
 * @param {string} venue - Venue name or text
 * @returns {string} Venue code
 */
function getVenueCode(venue) {
    const venueLower = (venue || '').toLowerCase();

    if (venueLower.includes('fat black pussycat') || venueLower.includes('fat black') || venueLower.includes('fbpc')) {
        return 'fatblackpussycat';
    }
    if (venueLower.includes('village underground') || venueLower === 'village') {
        return 'villageunderground';
    }
    if (
        venueLower.includes('macdougal') ||
        venueLower.includes('comedy cellar') ||
        venueLower.includes('cellar') ||
        venueLower === 'main' ||
        venueLower.includes('main stage') ||
        venueLower.includes('main room')
    ) {
        return 'macdougal';
    }
    return 'macdougal'; // Default
}

/**
 * Get display name for a venue code
 * @param {string} code - Venue code
 * @returns {string} Display name
 */
function getVenueDisplayName(code) {
    return VENUE_DISPLAY_NAMES[code] || code;
}

/**
 * Get room mapping for API room ID
 * @param {number} roomId - API room ID
 * @returns {Object|null} Room mapping
 */
function getRoomMapping(roomId) {
    return ROOM_MAPPING[roomId] || null;
}

module.exports = {
    VENUE_NAMES,
    ROOM_MAPPING,
    VENUE_DISPLAY_NAMES,
    VENUE_PATTERNS,
    getVenueCode,
    getVenueDisplayName,
    getRoomMapping
};
