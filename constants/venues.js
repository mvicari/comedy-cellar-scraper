/**
 * Venue Constants
 * Single source of truth for venue codes, names, and aliases
 */

const VENUE_CODES = {
    MACDOUGAL: 'macdougal',
    FAT_BLACK_PUSSYCAT: 'fatblackpussycat',
    VILLAGE_UNDERGROUND: 'villageunderground',
    LAS_VEGAS: 'lasvegas'
};

const VENUE_NAMES = {
    // MacDougal Street aliases
    [VENUE_CODES.MACDOUGAL]: 'Comedy Cellar (MacDougal St)',
    macdougalst: 'Comedy Cellar (MacDougal St)',
    macdougalstreet: 'Comedy Cellar (MacDougal St)',
    comedycellar: 'Comedy Cellar (MacDougal St)',
    ccomedycellar: 'Comedy Cellar (MacDougal St)',
    cellarmacdougal: 'Comedy Cellar (MacDougal St)',
    ccmacdougal: 'Comedy Cellar (MacDougal St)',
    comedycellarmacdougal: 'Comedy Cellar (MacDougal St)',
    comedycellarmacdougalst: 'Comedy Cellar (MacDougal St)',

    // Village Underground aliases
    [VENUE_CODES.VILLAGE_UNDERGROUND]: 'Village Underground',
    villageunderground: 'Village Underground',
    vu: 'Village Underground',
    villageu: 'Village Underground',
    cellarvu: 'Village Underground',
    cellarvillageunderground: 'Village Underground',
    comedycellarvillageunderground: 'Village Underground',

    // Fat Black Pussycat aliases
    [VENUE_CODES.FAT_BLACK_PUSSYCAT]: 'Fat Black Pussycat',
    fatblackpussy: 'Fat Black Pussycat',
    fbpc: 'Fat Black Pussycat',
    fatblackpussycat: 'Fat Black Pussycat',
    fatblackpussycatlounge: 'Fat Black Pussycat',
    fbpclounge: 'Fat Black Pussycat',

    // Las Vegas (Rio) aliases
    [VENUE_CODES.LAS_VEGAS]: 'Comedy Cellar Las Vegas (Rio)',
    vegas: 'Comedy Cellar Las Vegas (Rio)',
    rio: 'Comedy Cellar Las Vegas (Rio)',
    riolasvegas: 'Comedy Cellar Las Vegas (Rio)',
    comedycellarlasvegas: 'Comedy Cellar Las Vegas (Rio)',
    ccvegas: 'Comedy Cellar Las Vegas (Rio)'
};

/**
 * Get friendly venue label for a venue key
 * @param {string} key - Venue code or alias
 * @param {string} fallback - Fallback value if key not found
 * @returns {string} Friendly venue name
 */
function getFriendlyVenueLabel(key, fallback = '') {
    return VENUE_NAMES[key] || fallback || key;
}

/**
 * Get venue code from various formats
 * @param {string} venue - Venue name, code, or mixed format
 * @returns {string} Normalized venue code
 */
function normalizeVenueCode(venue) {
    if (!venue) return null;
    const venueLower = venue.toLowerCase();

    // Check if it's already a code
    if (Object.values(VENUE_CODES).includes(venueLower)) {
        return venueLower;
    }

    // Check if it matches a friendly name
    for (const [code, name] of Object.entries(VENUE_NAMES)) {
        if (name.toLowerCase() === venueLower || venueLower.includes(name.toLowerCase().replace(/\s+/g, ''))) {
            return code;
        }
    }

    return venueLower;
}

/**
 * Get all venue codes
 * @returns {string[]} Array of venue codes
 */
function getAllVenueCodes() {
    return Object.values(VENUE_CODES);
}

/**
 * Get all venue names
 * @returns {string[]} Array of venue names
 */
function getAllVenueNames() {
    return Array.from(new Set(Object.values(VENUE_NAMES)));
}

module.exports = {
    VENUE_CODES,
    VENUE_NAMES,
    getFriendlyVenueLabel,
    normalizeVenueCode,
    getAllVenueCodes,
    getAllVenueNames
};
