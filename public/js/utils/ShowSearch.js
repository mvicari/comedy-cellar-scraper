/**
 * ShowSearch - Enhanced search with fuzzy matching using Fuse.js
 */
class ShowSearch {
    constructor() {
        this.fuse = null;
        this.shows = [];
        this.searchHistory = [];
        this.maxHistorySize = 50;
    }

    /**
     * Initialize search with shows data
     */
    init(shows) {
        this.shows = shows;
        this.setupFuse();
    }

    /**
     * Setup Fuse.js with optimized configuration
     */
    setupFuse() {
        // Import Fuse.js dynamically if not available
        if (typeof Fuse === 'undefined') {
            this.loadFuseLibrary().then(() => {
                this.setupFuse();
            });
            return;
        }

        this.fuse = new Fuse(this.shows, {
            keys: [
                { name: 'venue', weight: 0.3 },
                { name: 'location', weight: 0.3 },
                { name: 'city', weight: 0.2 },
                { name: 'comedians.name', weight: 0.4 },
                { name: 'comedians.bio', weight: 0.1 },
                { name: 'time', weight: 0.1 }
            ],
            threshold: 0.3,
            includeScore: true,
            includeMatches: true,
            minMatchCharLength: 2,
            ignoreLocation: true,
            findAllMatches: true,
            useExtendedSearch: true
        });
    }

    /**
     * Load Fuse.js library dynamically
     */
    async loadFuseLibrary() {
        return new Promise((resolve, reject) => {
            if (typeof Fuse !== 'undefined') {
                resolve();
                return;
            }

            const script = document.createElement('script');
            script.src = 'https://cdn.jsdelivr.net/npm/fuse.js@7.0.0/dist/fuse.min.js';
            script.onload = () => resolve();
            script.onerror = () => reject(new Error('Failed to load Fuse.js'));
            document.head.appendChild(script);
        });
    }

    /**
     * Perform fuzzy search
     */
    search(query, options = {}) {
        if (!query || !this.fuse) {
            return this.shows;
        }

        // Add to search history
        this.addToHistory(query);

        const searchOptions = {
            limit: options.limit || 100,
            ...options
        };

        const results = this.fuse.search(query, searchOptions);
        
        // Return results with enhanced metadata
        return results.map(result => ({
            ...result.item,
            searchScore: result.score,
            searchMatches: result.matches
        }));
    }

    /**
     * Advanced search with filters
     */
    advancedSearch(query, filters = {}) {
        let results = this.search(query);

        // Apply additional filters
        if (filters.date) {
            results = results.filter(show => 
                show.displayDate === filters.date
            );
        }

        if (filters.venue) {
            results = results.filter(show => 
                show.venue === filters.venue
            );
        }

        if (filters.timePeriod) {
            results = results.filter(show => {
                const hour = show.hour || 0;
                switch (filters.timePeriod) {
                    case 'morning': return hour >= 6 && hour < 12;
                    case 'afternoon': return hour >= 12 && hour < 17;
                    case 'evening': return hour >= 17 && hour < 24;
                    case 'late': return hour >= 0 && hour < 6;
                    default: return true;
                }
            });
        }

        if (filters.comedian) {
            results = results.filter(show => 
                show.comedians.some(c => 
                    c.name.toLowerCase().includes(filters.comedian.toLowerCase())
                )
            );
        }

        return results;
    }

    /**
     * Get search suggestions
     */
    getSuggestions(query, limit = 5) {
        if (!query || query.length < 2) {
            return this.getPopularSearches(limit);
        }

        const suggestions = new Set();
        
        // Add comedian names
        this.shows.forEach(show => {
            show.comedians.forEach(comedian => {
                if (comedian.name.toLowerCase().includes(query.toLowerCase())) {
                    suggestions.add(comedian.name);
                }
            });
        });

        // Add venue names
        this.shows.forEach(show => {
            if (show.venue.toLowerCase().includes(query.toLowerCase())) {
                suggestions.add(show.venue);
            }
        });

        // Add from search history
        this.searchHistory.forEach(term => {
            if (term.toLowerCase().includes(query.toLowerCase())) {
                suggestions.add(term);
            }
        });

        return Array.from(suggestions).slice(0, limit);
    }

    /**
     * Get popular searches
     */
    getPopularSearches(limit = 5) {
        const popular = [
            'tonight',
            'tomorrow',
            'weekend',
            'comedy cellar',
            'village underground'
        ];

        return popular.slice(0, limit);
    }

    /**
     * Add search term to history
     */
    addToHistory(query) {
        if (!query || query.length < 2) return;

        // Remove if already exists
        this.searchHistory = this.searchHistory.filter(term => 
            term.toLowerCase() !== query.toLowerCase()
        );

        // Add to beginning
        this.searchHistory.unshift(query);

        // Limit history size
        if (this.searchHistory.length > this.maxHistorySize) {
            this.searchHistory = this.searchHistory.slice(0, this.maxHistorySize);
        }
    }

    /**
     * Get search history
     */
    getHistory(limit = 10) {
        return this.searchHistory.slice(0, limit);
    }

    /**
     * Clear search history
     */
    clearHistory() {
        this.searchHistory = [];
    }

    /**
     * Get search statistics
     */
    getStats() {
        return {
            totalShows: this.shows.length,
            totalComedians: this.getUniqueComedians().length,
            totalVenues: this.getUniqueVenues().length,
            searchHistorySize: this.searchHistory.length
        };
    }

    /**
     * Get unique comedians
     */
    getUniqueComedians() {
        const comedians = new Set();
        this.shows.forEach(show => {
            show.comedians.forEach(comedian => {
                comedians.add(comedian.name);
            });
        });
        return Array.from(comedians);
    }

    /**
     * Get unique venues
     */
    getUniqueVenues() {
        const venues = new Set();
        this.shows.forEach(show => {
            venues.add(show.venue);
        });
        return Array.from(venues);
    }

    /**
     * Highlight search matches in text
     */
    highlightMatches(text, matches) {
        if (!matches || matches.length === 0) {
            return text;
        }

        let highlightedText = text;
        matches.forEach(match => {
            const regex = new RegExp(`(${match.value})`, 'gi');
            highlightedText = highlightedText.replace(regex, '<mark>$1</mark>');
        });

        return highlightedText;
    }

    /**
     * Get search analytics
     */
    getSearchAnalytics() {
        const analytics = {
            totalSearches: this.searchHistory.length,
            uniqueSearches: new Set(this.searchHistory).size,
            mostSearched: this.getMostSearchedTerms(),
            searchTrends: this.getSearchTrends()
        };

        return analytics;
    }

    /**
     * Get most searched terms
     */
    getMostSearchedTerms(limit = 10) {
        const termCounts = {};
        this.searchHistory.forEach(term => {
            termCounts[term] = (termCounts[term] || 0) + 1;
        });

        return Object.entries(termCounts)
            .sort(([,a], [,b]) => b - a)
            .slice(0, limit)
            .map(([term, count]) => ({ term, count }));
    }

    /**
     * Get search trends (recent vs older searches)
     */
    getSearchTrends() {
        const recent = this.searchHistory.slice(0, 10);
        const older = this.searchHistory.slice(10, 20);

        return {
            recent: recent,
            older: older,
            trend: recent.length > older.length ? 'increasing' : 'decreasing'
        };
    }
}

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
    module.exports = ShowSearch;
}


