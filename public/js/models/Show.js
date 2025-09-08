/**
 * Show Model - Represents a comedy show with enhanced data structure
 */
class Show {
    constructor(data) {
        // Preserve provided id if present; otherwise, generate a normalized one
        this.id = data.id || this.generateId(data);
        this.date = data.date;
        this.displayDate = data.displayDate || data.date;
        this.time = data.time;
        this.venue = data.venue;
        this.location = data.location;
        this.city = data.city;
        this.cityCode = data.cityCode;
        this.comedians = this.normalizeComedians(data.comedians || []);
        this.reservationUrl = data.reservationUrl;
        this.forwardUrl = data.forwardUrl || null;
        this.createdAt = data.createdAt || new Date().toISOString();
        this.updatedAt = new Date().toISOString();
        
        // Special show properties
        this.isSpecialShow = data.isSpecialShow || false;
        this.showTitle = data.showTitle || null;
        this.showDescription = data.showDescription || null;
        
        // API data properties
        this.dataSource = data.dataSource || 'web_scraping';
        this.cover = data.cover;
        this.coverPrice = data.coverPrice;
        this.available = data.available;
        this.max = data.max;
        this.soldout = data.soldout || false;
        this.note = data.note;
        this.roomId = data.roomId;
        this.timestamp = data.timestamp;
        this.lastUpdated = data.lastUpdated;
    }

    /**
     * Generate unique ID for the show
     */
    generateId(data) {
        const dateStr = data.date || '';
        const timeStr = this.normalizeTimeForId(data.time || '');
        const venueStr = this.normalizeVenueForId(data.venue || '');
        return `${dateStr}-${timeStr}-${venueStr}`;
    }

    /**
     * Normalize 12-hour time for ID: e.g., "8:00 PM" -> "800 PM"
     */
    normalizeTimeForId(time12h) {
        const m = String(time12h).match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)/i);
        if (!m) return '';
        const h = m[1];
        const mm = m[2] ?? '00';
        const ap = m[3].toUpperCase();
        return `${h}${mm} ${ap}`;
    }

    /**
     * Normalize venue for ID: lowercase, keep spaces, remove non-word/space
     */
    normalizeVenueForId(venue) {
        return String(venue)
            .toLowerCase()
            .replace(/[^a-z0-9\s]/g, '')
            .replace(/\s+/g, ' ')
            .trim();
    }

    /**
     * Normalize comedians array to ensure consistent structure
     */
    normalizeComedians(comedians) {
        return comedians.map(comedian => {
            if (typeof comedian === 'string') {
                return {
                    name: comedian,
                    bio: 'No bio available',
                    website: null,
                    socialMedia: []
                };
            }
            return {
                name: comedian.name || 'Unknown',
                bio: comedian.bio || 'No bio available',
                website: comedian.website || null,
                socialMedia: comedian.socialMedia || []
            };
        });
    }

    /**
     * Get searchable text for filtering
     */
    get searchableText() {
        const comedianNames = this.comedians.map(c => c.name).join(' ');
        const comedianBios = this.comedians.map(c => c.bio).join(' ');
        const specialShowInfo = this.isSpecialShow ? 
            `${this.showTitle || ''} ${this.showDescription || ''}` : '';
        return [
            this.venue,
            this.location,
            this.city,
            comedianNames,
            comedianBios,
            specialShowInfo
        ].join(' ').toLowerCase();
    }

    /**
     * Get time in 24-hour format for sorting
     */
    get time24Hour() {
        return this.convertTo24Hour(this.time);
    }

    /**
     * Get time for sorting - late shows (after midnight) appear at end of day
     */
    get sortTime() {
        const time24 = this.time24Hour;
        if (!time24) return '00:00';
        
        // For shows after midnight (00:00 - 05:59), add 24 hours for sorting
        if (time24 < '06:00') {
            const hours = parseInt(time24.split(':')[0]) + 24;
            return hours.toString().padStart(2, '0') + time24.substring(2);
        }
        
        return time24;
    }

    /**
     * Convert 12-hour time to 24-hour format
     */
    convertTo24Hour(time12h) {
        try {
            const match = time12h.match(/(\d{1,2}):?(\d{0,2})\s*(am|pm)/i);
            if (!match) return '00:00';

            let hours = parseInt(match[1]);
            const minutes = match[2] || '00';
            const ampm = match[3].toLowerCase();

            if (ampm === 'pm' && hours < 12) {
                hours += 12;
            } else if (ampm === 'am' && hours === 12) {
                hours = 0;
            }

            return `${hours.toString().padStart(2, '0')}:${minutes.padStart(2, '0')}`;
        } catch (error) {
            return '00:00';
        }
    }

    /**
     * Get hour for time-based filtering
     */
    get hour() {
        const time24 = this.time24Hour;
        return parseInt(time24.split(':')[0]);
    }

    /**
     * Get time period (morning, afternoon, evening, late)
     */
    get timePeriod() {
        const hour = this.hour;
        if (hour >= 6 && hour < 12) return 'morning';
        if (hour >= 12 && hour < 17) return 'afternoon';
        if (hour >= 17 && hour < 24) return 'evening';
        return 'late';
    }

    /**
     * Check if show is today
     */
    get isToday() {
        const today = new Date().toISOString().split('T')[0];
        return this.displayDate === today;
    }

    /**
     * Check if show is tomorrow
     */
    get isTomorrow() {
        const tomorrow = new Date();
        tomorrow.setDate(tomorrow.getDate() + 1);
        return this.displayDate === tomorrow.toISOString().split('T')[0];
    }

    /**
     * Get formatted date string
     */
    getFormattedDate() {
        const date = new Date(this.displayDate + 'T00:00:00');
        return date.toLocaleDateString('en-US', {
            weekday: 'long',
            year: 'numeric',
            month: 'long',
            day: 'numeric'
        });
    }

    /**
     * Get short formatted date string
     */
    getShortFormattedDate() {
        const date = new Date(this.displayDate + 'T00:00:00');
        return date.toLocaleDateString('en-US', {
            weekday: 'short',
            month: 'short',
            day: 'numeric'
        });
    }

    /**
     * Serialize show data for storage
     */
    toJSON() {
        return {
            id: this.id,
            date: this.date,
            displayDate: this.displayDate,
            time: this.time,
            venue: this.venue,
            location: this.location,
            city: this.city,
            cityCode: this.cityCode,
            comedians: this.comedians,
            reservationUrl: this.reservationUrl,
            createdAt: this.createdAt,
            updatedAt: this.updatedAt,
            isSpecialShow: this.isSpecialShow,
            showTitle: this.showTitle,
            showDescription: this.showDescription,
            // API data properties
            dataSource: this.dataSource,
            cover: this.cover,
            coverPrice: this.coverPrice,
            available: this.available,
            max: this.max,
            soldout: this.soldout,
            note: this.note,
            roomId: this.roomId,
            timestamp: this.timestamp,
            lastUpdated: this.lastUpdated
        };
    }

    /**
     * Create Show instance from JSON data
     */
    static fromJSON(data) {
        return new Show(data);
    }

    /**
     * Compare shows for sorting
     */
    static compare(a, b) {
        // First by date
        const dateCompare = a.displayDate.localeCompare(b.displayDate);
        if (dateCompare !== 0) return dateCompare;

        // Then by time
        return a.time24Hour.localeCompare(b.time24Hour);
    }
}

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
    module.exports = Show;
}


