/**
 * Analytics - User behavior tracking and analytics
 */
class Analytics {
    constructor() {
        this.sessionId = this.generateSessionId();
        this.startTime = Date.now();
        this.events = [];
        this.cache = null;
        this.isEnabled = true;
        this.anonymizeData = true;
    }

    /**
     * Initialize analytics
     */
    async init(cache) {
        this.cache = cache;
        
        // Track page load
        this.track('page_load', {
            url: window.location.href,
            referrer: document.referrer,
            userAgent: navigator.userAgent,
            timestamp: Date.now()
        });

        // Track session start
        this.track('session_start', {
            sessionId: this.sessionId,
            timestamp: Date.now()
        });

        // Set up automatic tracking
        this.setupAutomaticTracking();
    }

    /**
     * Generate unique session ID
     */
    generateSessionId() {
        return 'session_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9);
    }

    /**
     * Track custom event
     */
    async track(event, data = {}) {
        if (!this.isEnabled) return;

        const eventData = {
            event,
            data: this.anonymizeData ? this.anonymize(data) : data,
            sessionId: this.sessionId,
            timestamp: Date.now(),
            url: window.location.href,
            userAgent: navigator.userAgent
        };

        this.events.push(eventData);

        // Save to cache if available
        if (this.cache) {
            try {
                await this.cache.saveAnalytics(event, eventData);
            } catch (error) {
                console.warn('Failed to save analytics:', error);
            }
        }

        // Send to server if available
        this.sendToServer(eventData);
    }

    /**
     * Anonymize sensitive data
     */
    anonymize(data) {
        const anonymized = { ...data };
        
        // Remove or hash sensitive information
        if (anonymized.userAgent) {
            anonymized.userAgent = this.hashString(anonymized.userAgent);
        }
        
        if (anonymized.ip) {
            anonymized.ip = this.hashString(anonymized.ip);
        }

        return anonymized;
    }

    /**
     * Simple hash function for anonymization
     */
    hashString(str) {
        let hash = 0;
        for (let i = 0; i < str.length; i++) {
            const char = str.charCodeAt(i);
            hash = ((hash << 5) - hash) + char;
            hash = hash & hash; // Convert to 32-bit integer
        }
        return hash.toString(36);
    }

    /**
     * Send analytics to server
     */
    async sendToServer(eventData) {
        try {
            // Batch events for efficiency
            if (this.events.length >= 10 || Date.now() - this.startTime > 30000) {
                await this.flushEvents();
            }
        } catch (error) {
            console.warn('Failed to send analytics to server:', error);
        }
    }

    /**
     * Flush events to server
     */
    async flushEvents() {
        if (this.events.length === 0) return;

        try {
            const response = await fetch('/api/analytics', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    sessionId: this.sessionId,
                    events: this.events
                })
            });

            if (response.ok) {
                this.events = []; // Clear sent events
            }
        } catch (error) {
            console.warn('Failed to flush analytics events:', error);
        }
    }

    /**
     * Set up automatic event tracking
     */
    setupAutomaticTracking() {
        // Track page visibility changes
        document.addEventListener('visibilitychange', () => {
            this.track('visibility_change', {
                hidden: document.hidden,
                timestamp: Date.now()
            });
        });

        // Track clicks on important elements
        document.addEventListener('click', (event) => {
            const target = event.target;
            const tagName = target.tagName.toLowerCase();
            
            if (tagName === 'a' || tagName === 'button') {
                this.track('click', {
                    element: tagName,
                    text: target.textContent?.trim(),
                    href: target.href,
                    className: target.className,
                    id: target.id
                });
            }
        });

        // Track form interactions
        document.addEventListener('input', (event) => {
            const target = event.target;
            if (target.tagName.toLowerCase() === 'input' || 
                target.tagName.toLowerCase() === 'select') {
                this.track('form_input', {
                    element: target.tagName.toLowerCase(),
                    name: target.name,
                    type: target.type,
                    value: target.value?.length || 0 // Track length, not actual value
                });
            }
        });

        // Track scroll depth
        let maxScrollDepth = 0;
        window.addEventListener('scroll', () => {
            const scrollDepth = Math.round(
                (window.scrollY / (document.body.scrollHeight - window.innerHeight)) * 100
            );
            
            if (scrollDepth > maxScrollDepth) {
                maxScrollDepth = scrollDepth;
                this.track('scroll_depth', {
                    depth: scrollDepth,
                    timestamp: Date.now()
                });
            }
        });

        // Track page unload
        window.addEventListener('beforeunload', () => {
            this.track('page_unload', {
                sessionDuration: Date.now() - this.startTime,
                maxScrollDepth: maxScrollDepth,
                eventsCount: this.events.length
            });
            
            // Flush remaining events
            this.flushEvents();
        });
    }

    /**
     * Track comedian view
     */
    trackComedianView(comedian) {
        this.track('comedian_view', {
            comedian: comedian.name,
            bio: comedian.bio ? 'has_bio' : 'no_bio',
            timestamp: Date.now()
        });
    }

    /**
     * Track show interaction
     */
    trackShowInteraction(show, action) {
        this.track('show_interaction', {
            action: action,
            showId: show.id,
            venue: show.venue,
            time: show.time,
            comedianCount: show.comedians.length,
            timestamp: Date.now()
        });
    }

    /**
     * Track search
     */
    trackSearch(query, resultsCount) {
        this.track('search', {
            query: query,
            resultsCount: resultsCount,
            timestamp: Date.now()
        });
    }

    /**
     * Track filter usage
     */
    trackFilter(filterType, filterValue) {
        this.track('filter_used', {
            filterType: filterType,
            filterValue: filterValue,
            timestamp: Date.now()
        });
    }

    /**
     * Track error
     */
    trackError(error, context = {}) {
        this.track('error', {
            message: error.message,
            stack: error.stack,
            context: context,
            timestamp: Date.now()
        });
    }

    /**
     * Track performance metrics
     */
    trackPerformance(metric, value) {
        this.track('performance', {
            metric: metric,
            value: value,
            timestamp: Date.now()
        });
    }

    /**
     * Get analytics summary
     */
    getSummary() {
        const now = Date.now();
        const sessionDuration = now - this.startTime;
        
        const eventTypes = {};
        this.events.forEach(event => {
            eventTypes[event.event] = (eventTypes[event.event] || 0) + 1;
        });

        return {
            sessionId: this.sessionId,
            sessionDuration: sessionDuration,
            eventsCount: this.events.length,
            eventTypes: eventTypes,
            startTime: this.startTime,
            endTime: now
        };
    }

    /**
     * Enable/disable analytics
     */
    setEnabled(enabled) {
        this.isEnabled = enabled;
        this.track('analytics_toggle', {
            enabled: enabled,
            timestamp: Date.now()
        });
    }

    /**
     * Set anonymization preference
     */
    setAnonymization(enabled) {
        this.anonymizeData = enabled;
    }

    /**
     * Export analytics data
     */
    exportData() {
        return {
            sessionId: this.sessionId,
            events: this.events,
            summary: this.getSummary()
        };
    }

    /**
     * Clear analytics data
     */
    clearData() {
        this.events = [];
        this.startTime = Date.now();
    }
}

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
    module.exports = Analytics;
}


