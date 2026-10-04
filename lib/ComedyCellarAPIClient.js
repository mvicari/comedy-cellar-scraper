const axios = require('axios');
const logger = require('../utils/logger').child('APIClient');
const config = require('../config/default');
const { ROOM_MAPPING, VENUE_NAMES } = require('../constants/venues');

class ComedyCellarAPIClient {
    constructor() {
        this.baseURL = 'https://www.comedycellar.com/reservations/api';
        this.headers = {
            'Content-Type': 'application/json',
            Accept: '*/*',
            'Accept-Encoding': 'gzip, deflate, br, zstd',
            'Accept-Language': 'en-US,en;q=0.9',
            Origin: 'https://www.comedycellar.com',
            Referer: 'https://www.comedycellar.com/reservations-newyork/',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36',
            'Cache-Control': 'no-cache',
            Pragma: 'no-cache',
            'Sec-Fetch-Dest': 'empty',
            'Sec-Fetch-Mode': 'cors',
            'Sec-Fetch-Site': 'same-origin',
            'Sec-Ch-Ua': '"Chromium";v="139", "Not;A=Brand";v="99"',
            'Sec-Ch-Ua-Mobile': '?0',
            'Sec-Ch-Ua-Platform': '"Windows"',
            Priority: 'u=1, i',
            DNT: '1',
            Connection: 'keep-alive',
            'Upgrade-Insecure-Requests': '1'
        };

        // API monitoring
        this.apiStats = {
            totalRequests: 0,
            successfulRequests: 0,
            failedRequests: 0,
            lastSuccess: null,
            lastFailure: null,
            successRate: 0
        };

        // Session persistence
        this.sessionCookies = null;
        this.sessionPromise = null; // in-flight session bootstrap shared by concurrent callers
        this.lastSessionTime = null;
        this.sessionExpiry = null;
        this.sessionHealth = {
            isValid: false,
            lastHealthCheck: null,
            consecutiveFailures: 0,
            maxFailures: 3
        };

        // Rate limiting and circuit breaker
        this.rateLimiter = {
            lastRequestTime: 0,
            minDelayBetweenRequests: 1000, // 1 second minimum
            adaptiveDelay: 1000,
            maxDelay: 10000, // 10 seconds max
            backoffMultiplier: 1.5,
            jitterRange: 0.3 // 30% jitter
        };

        this.circuitBreaker = {
            state: 'CLOSED', // CLOSED, OPEN, HALF_OPEN
            failureCount: 0,
            failureThreshold: 5,
            recoveryTimeout: 30000, // 30 seconds
            lastFailureTime: null,
            successCount: 0,
            successThreshold: 3
        };

        // Fallback optimization
        this.fallbackOptimizer = {
            dateSuccessRate: new Map(), // Track success rate per date
            dateLastFailure: new Map(), // Last API failure time per date
            dateRetryAfterMs: 30 * 60 * 1000, // Re-probe a low-success date after this long
            lastFallbackTime: null,
            fallbackCooldown: 60000, // 1 minute cooldown between fallbacks
            qualityThreshold: 0.8, // 80% quality threshold for API data
            hybridMode: false, // Whether to use hybrid API + web scraping
            dataComparison: {
                apiDataQuality: 0,
                webScrapingQuality: 0,
                lastComparison: null
            }
        };
    }

    async getShowsForDate(date, retryCount = 0) {
        const maxRetries = config.api.retryAttempts;
        const baseDelay = config.api.retryDelay;

        try {
            logger.debug(`Attempting to fetch shows from Comedy Cellar API for date: ${date} (attempt ${retryCount + 1}/${maxRetries + 1})`);

            // Check if we should attempt API (fallback optimization)
            if (!this.shouldAttemptAPI(date)) {
                logger.debug('Fallback optimizer suggests skipping API attempt');
                return null;
            }

            // Enforce rate limiting
            await this.enforceRateLimit();

            // Update API stats
            this.apiStats.totalRequests++;

            // Create a persistent session with cookies
            const session = axios.create({
                baseURL: this.baseURL,
                headers: this.headers,
                timeout: config.api.timeout,
                withCredentials: true
            });

            // Step 1: Visit the main page to establish session (or reuse existing)
            logger.debug('Step 1: Establishing session...');

            if (this.isSessionValid()) {
                const sessionAge = Math.round((Date.now() - this.lastSessionTime) / 1000);
                logger.debug(`Reusing existing session (age: ${sessionAge}s, valid: ${this.sessionHealth.isValid})`);
            } else {
                // Concurrent scrape workers share one bootstrap instead of each fetching the page
                if (!this.sessionPromise) {
                    this.sessionPromise = this.establishSession(session)
                        .finally(() => { this.sessionPromise = null; });
                }
                await this.sessionPromise;
            }
            if (this.isSessionValid()) {
                session.defaults.headers.Cookie = this.sessionCookies;
            }

            // Step 2: Get the header token
            logger.debug('Step 2: Getting header token...');
            const headerResponse = await session.post('/header', {});

            if (headerResponse.status !== 200 || !headerResponse.data.data.header) {
                logger.warn('Failed to get header token from API');
                return null;
            }

            const headerToken = headerResponse.data.data.header;
            logger.debug('Got header token');

            // Add delay between header and getShows requests
            await new Promise(resolve => setTimeout(resolve, 500 + Math.random() * 1000));

            // Step 3: Set up headers with token and page creation timestamp
            const pageCreationTime = Math.floor(Date.now() / 1000);
            const enhancedHeaders = {
                ...this.headers,
                'X-Code-Localize': headerToken,
                'X-Page-Creation': pageCreationTime.toString(),
                // Add dynamic referer with date context
                Referer: `https://www.comedycellar.com/reservations-newyork/?date=${date}`
            };

            // Step 4: Try to get shows data
            logger.debug('Step 3: Fetching shows data...');
            const requestBody = { date };

            const response = await session.post('/getShows', requestBody, {
                headers: enhancedHeaders,
                validateStatus: function (status) {
                    return status < 500;
                }
            });

            logger.debug('Response status:', response.status);

            if (response.status === 200 && response.data && response.data.message === 'Ok' && response.data.data) {
                logger.info(`Successfully fetched shows from Comedy Cellar API for ${date}`);
                // Update success stats
                this.apiStats.successfulRequests++;
                this.apiStats.lastSuccess = new Date().toISOString();
                this.apiStats.successRate = (this.apiStats.successfulRequests / this.apiStats.totalRequests) * 100;

                // Update session health on success
                this.updateSessionHealth(true);

                // Update rate limiting and circuit breaker on success
                this.updateRateLimitDelay(true);
                this.recordRequestResult(true);

                // Update fallback optimizer on success
                this.updateDateSuccessRate(date, true);

                return this.transformAPIData(response.data.data);
            } else if (response.status === 500 && retryCount < maxRetries) {
                // Rate limiting or server error - retry with exponential backoff
                const delay = baseDelay * Math.pow(2, retryCount) + Math.random() * 1000;
                logger.info(`API returned 500 error, retrying in ${Math.round(delay)}ms...`);
                await new Promise(resolve => setTimeout(resolve, delay));
                return this.getShowsForDate(date, retryCount + 1);
            } else {
                logger.info(`API returned status ${response.status}, falling back to web scraping`);
                // Update failure stats
                this.apiStats.failedRequests++;
                this.apiStats.lastFailure = new Date().toISOString();
                this.apiStats.successRate = (this.apiStats.successfulRequests / this.apiStats.totalRequests) * 100;

                // Update session health on failure
                this.updateSessionHealth(false);

                // Update rate limiting and circuit breaker on failure
                this.updateRateLimitDelay(false);
                this.recordRequestResult(false);

                // Update fallback optimizer on failure
                this.updateDateSuccessRate(date, false);
                this.fallbackOptimizer.lastFallbackTime = Date.now();

                return null;
            }
        } catch (error) {
            if (error.response && error.response.status === 500 && retryCount < maxRetries) {
                // Rate limiting or server error - retry with exponential backoff
                const delay = baseDelay * Math.pow(2, retryCount) + Math.random() * 1000;
                logger.info(`API error 500, retrying in ${Math.round(delay)}ms...`);
                await new Promise(resolve => setTimeout(resolve, delay));
                return this.getShowsForDate(date, retryCount + 1);
            } else {
                logger.info('Comedy Cellar API unavailable, falling back to web scraping', { error: error.message });
                // Update failure stats
                this.apiStats.failedRequests++;
                this.apiStats.lastFailure = new Date().toISOString();
                this.apiStats.successRate = (this.apiStats.successfulRequests / this.apiStats.totalRequests) * 100;

                // Update session health on failure
                this.updateSessionHealth(false);

                // Update rate limiting and circuit breaker on failure
                this.updateRateLimitDelay(false);
                this.recordRequestResult(false);

                // Update fallback optimizer on failure
                this.updateDateSuccessRate(date, false);
                this.fallbackOptimizer.lastFallbackTime = Date.now();

                return null;
            }
        }
    }

    /**
     * Fetch the reservations page once to obtain session cookies. Never rejects.
     * @param {import('axios').AxiosInstance} session
     * @returns {Promise<void>}
     */
    async establishSession(session) {
        try {
            const sessionResponse = await session.get('https://www.comedycellar.com/reservations-newyork/');
            logger.debug('Session established');

            // Store cookies for reuse
            const setCookie = sessionResponse.headers && sessionResponse.headers['set-cookie'];
            if (setCookie && setCookie.length) {
                // A Cookie request header carries only name=value pairs, not the
                // Path/Expires/HttpOnly attributes from Set-Cookie
                this.sessionCookies = setCookie.map(c => String(c).split(';')[0].trim()).join('; ');
                this.lastSessionTime = Date.now();

                // Parse cookie expiry
                this.sessionExpiry = this.parseCookieExpiry(setCookie[0]);

                // Reset session health on new session
                this.sessionHealth.consecutiveFailures = 0;
                this.sessionHealth.isValid = true;
                this.sessionHealth.lastHealthCheck = new Date().toISOString();

                logger.debug(`Session expiry: ${this.sessionExpiry ? new Date(this.sessionExpiry).toISOString() : 'Unknown'}`);
            }

            // Add human-like delay
            await new Promise(resolve => setTimeout(resolve, 1000 + Math.random() * 2000));
        } catch (error) {
            logger.warn('Session establishment failed:', error.message);
        }
    }

    parseCookieExpiry(cookieString) {
        try {
            const expiryMatch = cookieString.match(/Expires=([^;]+)/);
            if (expiryMatch) {
                return new Date(expiryMatch[1]).getTime();
            }
        } catch (error) {
            logger.warn('Error parsing cookie expiry:', error.message);
        }
        return null;
    }

    isSessionValid() {
        if (!this.sessionCookies || !this.lastSessionTime) {
            return false;
        }

        // Check if session is expired
        if (this.sessionExpiry && Date.now() > this.sessionExpiry) {
            logger.debug('Session expired, need to refresh');
            return false;
        }

        // Check session age (max 5 minutes)
        const sessionAge = (Date.now() - this.lastSessionTime) / 1000;
        if (sessionAge > 300) {
            logger.debug(`Session too old (${Math.round(sessionAge)}s), need to refresh`);
            return false;
        }

        // Check session health
        if (this.sessionHealth.consecutiveFailures >= this.sessionHealth.maxFailures) {
            logger.debug('Session has too many consecutive failures, need to refresh');
            return false;
        }

        return true;
    }

    updateSessionHealth(success) {
        if (success) {
            this.sessionHealth.consecutiveFailures = 0;
            this.sessionHealth.isValid = true;
        } else {
            this.sessionHealth.consecutiveFailures++;
            if (this.sessionHealth.consecutiveFailures >= this.sessionHealth.maxFailures) {
                this.sessionHealth.isValid = false;
            }
        }
        this.sessionHealth.lastHealthCheck = new Date().toISOString();
    }

    getSessionInfo() {
        return {
            hasSession: !!this.sessionCookies,
            sessionAge: this.lastSessionTime ? Math.round((Date.now() - this.lastSessionTime) / 1000) : null,
            lastSessionTime: this.lastSessionTime ? new Date(this.lastSessionTime).toISOString() : null,
            sessionExpiry: this.sessionExpiry ? new Date(this.sessionExpiry).toISOString() : null,
            sessionValid: this.isSessionValid(),
            sessionHealth: this.sessionHealth
        };
    }

    // Rate limiting methods
    async enforceRateLimit() {
        // Reserve the next slot synchronously. Reading lastRequestTime and only updating it
        // after the wait let N concurrent callers all compute the same delay and then fire
        // together, so the limiter did nothing under the scraper's worker pool.
        const now = Date.now();
        const slot = Math.max(now, this.rateLimiter.lastRequestTime + this.rateLimiter.adaptiveDelay);
        this.rateLimiter.lastRequestTime = slot;

        const delayNeeded = slot - now;
        if (delayNeeded > 0) {
            logger.debug(`Rate limiting: waiting ${Math.round(delayNeeded)}ms before next request`);
            await new Promise(resolve => setTimeout(resolve, delayNeeded));
        }
    }

    updateRateLimitDelay(success) {
        if (success) {
            // Decrease delay on success (but not below minimum)
            this.rateLimiter.adaptiveDelay = Math.max(
                this.rateLimiter.minDelayBetweenRequests,
                this.rateLimiter.adaptiveDelay / this.rateLimiter.backoffMultiplier
            );
        } else {
            // Increase delay on failure (but not above maximum)
            this.rateLimiter.adaptiveDelay = Math.min(
                this.rateLimiter.maxDelay,
                this.rateLimiter.adaptiveDelay * this.rateLimiter.backoffMultiplier
            );
        }

        // Add jitter to prevent thundering herd
        const jitter = this.rateLimiter.adaptiveDelay * this.rateLimiter.jitterRange * (Math.random() - 0.5);
        this.rateLimiter.adaptiveDelay = Math.max(0, this.rateLimiter.adaptiveDelay + jitter);

        logger.debug(`Rate limit delay updated: ${Math.round(this.rateLimiter.adaptiveDelay)}ms (success: ${success})`);
    }

    // Circuit breaker methods
    canMakeRequest() {
        const now = Date.now();

        switch (this.circuitBreaker.state) {
        case 'CLOSED':
            return true;

        case 'OPEN':
            if (now - this.circuitBreaker.lastFailureTime > this.circuitBreaker.recoveryTimeout) {
                logger.info('Circuit breaker: transitioning to HALF_OPEN');
                this.circuitBreaker.state = 'HALF_OPEN';
                this.circuitBreaker.successCount = 0;
                return true;
            }
            return false;

        case 'HALF_OPEN':
            return true;

        default:
            return true;
        }
    }

    recordRequestResult(success) {
        if (success) {
            this.circuitBreaker.failureCount = 0;

            if (this.circuitBreaker.state === 'HALF_OPEN') {
                this.circuitBreaker.successCount++;
                if (this.circuitBreaker.successCount >= this.circuitBreaker.successThreshold) {
                    logger.info('Circuit breaker: transitioning to CLOSED');
                    this.circuitBreaker.state = 'CLOSED';
                }
            }
        } else {
            this.circuitBreaker.failureCount++;
            this.circuitBreaker.lastFailureTime = Date.now();

            if (this.circuitBreaker.failureCount >= this.circuitBreaker.failureThreshold) {
                logger.warn('Circuit breaker: transitioning to OPEN');
                this.circuitBreaker.state = 'OPEN';
            }
        }
    }

    getCircuitBreakerInfo() {
        return {
            state: this.circuitBreaker.state,
            failureCount: this.circuitBreaker.failureCount,
            failureThreshold: this.circuitBreaker.failureThreshold,
            lastFailureTime: this.circuitBreaker.lastFailureTime
                ? new Date(this.circuitBreaker.lastFailureTime).toISOString()
                : null,
            successCount: this.circuitBreaker.successCount,
            successThreshold: this.circuitBreaker.successThreshold
        };
    }

    // Fallback optimization methods
    shouldAttemptAPI(date) {
        // `??`, not `||`: a rate of exactly 0 must not read as a perfect 1.0
        const dateSuccessRate = this.fallbackOptimizer.dateSuccessRate.get(date) ?? 1.0;
        const timeSinceLastFallback = this.fallbackOptimizer.lastFallbackTime
            ? Date.now() - this.fallbackOptimizer.lastFallbackTime
            : Infinity;

        // Don't attempt API if:
        // 1. Circuit breaker is OPEN
        // 2. Date has very low success rate (< 20%)
        // 3. We just did a fallback recently (< 1 minute)
        if (!this.canMakeRequest()) {
            logger.warn('Circuit breaker is OPEN, skipping API attempt');
            return false;
        }

        // A skipped date can never record a success, so without a retry window one bad
        // patch would bench that date's API data (prices, seats) until the process restarts
        const lastDateFailure = this.fallbackOptimizer.dateLastFailure.get(date) || 0;
        const dateRetryDue = Date.now() - lastDateFailure >= this.fallbackOptimizer.dateRetryAfterMs;
        if (dateSuccessRate < 0.2 && !dateRetryDue) {
            logger.warn(`Date ${date} has low success rate (${(dateSuccessRate * 100).toFixed(1)}%), skipping API attempt`);
            return false;
        }

        if (timeSinceLastFallback < this.fallbackOptimizer.fallbackCooldown) {
            logger.info(`Recent fallback (${Math.round(timeSinceLastFallback / 1000)}s ago), skipping API attempt`);
            return false;
        }

        return true;
    }

    updateDateSuccessRate(date, success) {
        const currentRate = this.fallbackOptimizer.dateSuccessRate.get(date) ?? 1.0;
        const newRate = success
            ? Math.min(1.0, currentRate + 0.1) // Increase on success
            : Math.max(0.0, currentRate - 0.2);  // Decrease on failure

        this.fallbackOptimizer.dateSuccessRate.set(date, newRate);
        if (success) {
            this.fallbackOptimizer.dateLastFailure.delete(date);
        } else {
            this.fallbackOptimizer.dateLastFailure.set(date, Date.now());
        }
        this.pruneDateStats();
        logger.debug(`Date ${date} success rate updated: ${(newRate * 100).toFixed(1)}%`);
    }

    /**
     * Drop per-date stats for dates that are already in the past (keys are YYYY-MM-DD),
     * so the maps don't grow by one entry per day for the life of the process.
     */
    pruneDateStats() {
        const cutoff = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
        for (const map of [this.fallbackOptimizer.dateSuccessRate, this.fallbackOptimizer.dateLastFailure]) {
            for (const date of map.keys()) {
                if (date < cutoff) map.delete(date);
            }
        }
    }

    assessDataQuality(apiData, webScrapingData) {
        if (!apiData || !webScrapingData) return { api: 0, web: 0 };

        const apiQuality = this.calculateDataQuality(apiData);
        const webQuality = this.calculateDataQuality(webScrapingData);

        this.fallbackOptimizer.dataComparison.apiDataQuality = apiQuality;
        this.fallbackOptimizer.dataComparison.webScrapingQuality = webQuality;
        this.fallbackOptimizer.dataComparison.lastComparison = new Date().toISOString();

        logger.debug(`Data quality assessment - API: ${(apiQuality * 100).toFixed(1)}%, Web: ${(webQuality * 100).toFixed(1)}%`);

        return { api: apiQuality, web: webQuality };
    }

    calculateDataQuality(data) {
        if (!data || !data.shows || data.shows.length === 0) return 0;

        let qualityScore = 0;
        const shows = data.shows;

        // Check for essential fields
        const hasEssentialFields = shows.every(show =>
            show.id && show.date && show.time && show.location
        );
        if (hasEssentialFields) qualityScore += 0.3;

        // Check for rich metadata (API data)
        const hasRichMetadata = shows.every(show =>
            show.cover !== undefined && show.available !== undefined && show.max !== undefined
        );
        if (hasRichMetadata) qualityScore += 0.4;

        // Check for comedian information
        const hasComedianInfo = shows.some(show =>
            show.comedians && show.comedians.length > 0
        );
        if (hasComedianInfo) qualityScore += 0.2;

        // Check for special show information
        const hasSpecialShows = shows.some(show =>
            show.isSpecialShow || show.showTitle
        );
        if (hasSpecialShows) qualityScore += 0.1;

        return Math.min(1.0, qualityScore);
    }

    shouldUseHybridMode() {
        const { apiDataQuality, webScrapingQuality } = this.fallbackOptimizer.dataComparison;

        // Use hybrid mode if both data sources have reasonable quality
        // and API quality is significantly better
        return apiDataQuality > 0.7 && webScrapingQuality > 0.5 &&
               apiDataQuality > webScrapingQuality + 0.2;
    }

    getFallbackOptimizerInfo() {
        const dateSuccessRates = {};
        for (const [date, rate] of this.fallbackOptimizer.dateSuccessRate) {
            dateSuccessRates[date] = Math.round(rate * 100) / 100;
        }

        return {
            dateSuccessRates,
            lastFallbackTime: this.fallbackOptimizer.lastFallbackTime
                ? new Date(this.fallbackOptimizer.lastFallbackTime).toISOString()
                : null,
            fallbackCooldown: this.fallbackOptimizer.fallbackCooldown,
            qualityThreshold: this.fallbackOptimizer.qualityThreshold,
            hybridMode: this.fallbackOptimizer.hybridMode,
            dataComparison: this.fallbackOptimizer.dataComparison
        };
    }

    transformAPIData(apiData) {
        const shows = [];
        const showInfo = apiData.showInfo;

        if (!showInfo || !showInfo.shows) {
            return { shows: [], locations: {}, lastUpdated: new Date().toISOString(), totalShows: 0 };
        }

        // Use shared room mapping from constants

        logger.debug(`Transforming ${showInfo.shows.length} shows from API data for ${showInfo.date}`);

        showInfo.shows.forEach(show => {
            let room = ROOM_MAPPING[show.roomId] || ROOM_MAPPING[1];
            const time = this.formatTime(show.time);

            // Normalize roomId so FBPC Bar/Lounge show up distinctly while keeping
            // numeric IDs for other rooms (used by the frontend for VU detection, etc.)
            let normalizedRoomId = show.roomId;
            if (room && room.roomId) {
                normalizedRoomId = room.roomId; // 'bar' | 'lounge' for FBPC
            }

            // Determine if this is a special show
            const isSpecialShow = this.detectSpecialShow(show);

            // If this is a Mint Comedy stream, standardize venue to Village Underground
            if (show.mint === true) {
                room = ROOM_MAPPING[2];
            }

            // Compute availability metrics; minimize false positives
            const hasCounts = Number.isFinite(show.max) && show.max > 0 &&
                Number.isFinite(show.totalGuests) && show.totalGuests >= 0;
            const seatsAvailable = hasCounts
                ? Math.max(0, show.max - show.totalGuests)
                : (Number.isFinite(show.available) ? Math.max(0, show.available) : null);
            // Only mark as sold out if API explicitly says so AND available seats is 0
            // This prevents false positives when the API's soldout flag is inconsistent
            const normalizedSoldOut = show.soldout === true && seatsAvailable === 0;
            const vMaxValid = Number.isFinite(show.venueMax) && show.venueMax > 0;
            // "Almost sold out" per site rule, but only when counts appear valid and API does not mark sold out
            const almostByCounts = (!normalizedSoldOut && hasCounts && vMaxValid &&
                seatsAvailable > 0 && seatsAvailable <= show.venueMax);

            const transformedShow = {
                id: show.id,
                date: showInfo.date,
                displayDate: showInfo.date,
                time,
                location: room.name,
                city: room.code,
                comedians: show.comedians || [], // Preserve comedian information
                venue: room.code,
                cityCode: room.code,
                reservationUrl: `https://www.comedycellar.com/reservations-newyork/?showid=${show.timestamp || show.id}`,
                // Special show information
                showTitle: isSpecialShow ? this.extractShowTitle(show) : null,
                showDescription: isSpecialShow ? this.extractShowDescription(show) : null,
                isSpecialShow,
                // Rich API data - these are the key advantages of using the API
                cover: show.cover,
                coverPrice: `$${show.cover}`,
                available: seatsAvailable,
                max: show.max,
                soldout: normalizedSoldOut,
                forwardUrl: show.forwardUrl || show.forwardurl || null,
                note: show.note,
                timestamp: show.timestamp,
                // Room information
                roomId: normalizedRoomId,
                // Mint streaming flag
                mint: !!show.mint,
                // Almost sold out (explicit formula from site JS)
                almostSoldOut: almostByCounts,
                // Additional metadata from API
                dataSource: 'api', // Mark this as API data
                lastUpdated: new Date().toISOString()
            };

            // If flagged as Mint but no external link provided, link to Mint Comedy
            if (transformedShow.mint && !transformedShow.forwardUrl) {
                transformedShow.forwardUrl = 'https://mintcomedy.com/live-shows/';
            }

            // Flag holiday shows
            // Check original show object fields as transformed fields might be normalized
            const rawDesc = (show.description || '').toLowerCase();
            const rawNote = (show.note || '').toLowerCase();

            if (rawDesc.includes('holiday show') || rawNote.includes('holiday show')) {
                transformedShow.isHolidayShow = true;
            }

            shows.push(transformedShow);
        });

        return {
            shows,
            locations: VENUE_NAMES,
            lastUpdated: new Date().toISOString(),
            totalShows: shows.length
        };
    }

    detectSpecialShow(show) {
        // Check if it's marked as special in the API
        if (show.special) return true;

        // Explicit known-title check: Come To Papa
        const descL = (show.description || '').toLowerCase();
        const noteL = (show.note || '').toLowerCase();
        if (descL.includes('come to papa') || noteL.includes('come to papa')) {
            return true;
        }
        // Explicit known-title check: Hot Soup
        if (descL.includes('hot soup') || noteL.includes('hot soup')) {
            return true;
        }
        // Explicit known-title check: New Joke Night
        if (descL.includes('new joke night') || noteL.includes('new joke night')) {
            return true;
        }
        // Explicit known-title check: Brunch Show
        if (descL.includes('brunch show') || noteL.includes('brunch show')) {
            return true;
        }

        // Check note and description for special show indicators
        const textToCheck = ((show.note || '') + ' ' + (show.description || '')).toLowerCase();
        const specialIndicators = [
            'special',
            'one-man show',
            'one man show',
            'one comic working on a new hour',
            'working on a new hour',
            'returns to',
            'an hour with',
            'presents',
            'work in progress',
            'secret',
            'guest',
            'new joke night',
            'chemistry set',
            'hot soup comedy',
            'not an ordinary cellar showcase',
            'this is not an ordinary',
            'not a comedy cellar show',
            'live taping'
        ];

        if (specialIndicators.some(indicator => textToCheck.includes(indicator))) {
            return true;
        }

        // Check if it's a single comedian show (likely a special show)
        if (show.comedians && show.comedians.length === 1) {
            return true;
        }

        // Check if it has an external ticketing link (forwardUrl) - indicates special event
        if (show.forwardUrl || show.forwardurl) {
            return true;
        }

        return false;
    }

    extractShowTitle(show) {
        // Extract the show title from the show data
        logger.debug('extractShowTitle called for show:', {
            id: show.id,
            description: show.description,
            comedians: show.comedians?.length,
            note: show.note?.substring(0, 100) + '...'
        });

        // Known special title normalization: Come To Papa
        const descLower = (show.description || '').toLowerCase();
        const noteLower = (show.note || '').toLowerCase();
        if (descLower.includes('come to papa') || noteLower.includes('come to papa')) {
            return 'Come To Papa';
        }
        // Known special title normalization: Hot Soup
        if (descLower.includes('hot soup') || noteLower.includes('hot soup')) {
            // The house style is "Hot Soup in the FBPC"
            return 'Hot Soup in the FBPC';
        }
        // Known special title normalization: New Joke Night
        if (descLower.includes('new joke night') || noteLower.includes('new joke night')) {
            return 'New Joke Night';
        }
        // Known special title normalization: Brunch Show
        if (descLower.includes('brunch show') || noteLower.includes('brunch show')) {
            return 'Sunday Brunch Show';
        }
        // Known special title normalization: The Bonfire
        if (descLower.includes('the bonfire') || noteLower.includes('the bonfire')) {
            return 'The Bonfire Christmas Show';
        }

        // First, try to extract from the description field
        if (show.description) {
            // Remove time patterns from description
            const timePattern = /^\d{1,2}:?\d{0,2}\s*(am|pm)?\s*/i;
            let title = show.description.replace(timePattern, '').trim();

            // Fix known typos in show titles
            if (title.includes('Work In Progresso Show')) {
                title = title.replace('Work In Progresso Show', 'Work In Progress Show');
                logger.debug('Fixed typo: Work In Progresso Show -> Work In Progress Show');
            }

            if (title && title.length > 0) {
                logger.debug('Title extracted from description:', title);
                return title;
            }
        }

        // Fallback: If there's a note with special show information, try to extract from it
        if (show.note) {
            const note = show.note.toLowerCase();

            // Check for specific patterns in the note
            if (note.includes('one-man show') || note.includes('one man show')) {
                // This is a one-man show, construct title from comedian name
                if (show.comedians && show.comedians.length === 1) {
                    const comedianName = show.comedians[0].name;
                    logger.debug('Creating title for one-man show:', `An Hour with ${comedianName}`);
                    return `An Hour with ${comedianName}`;
                }
            }

            // Check for other special show patterns
            if (note.includes('work in progress')) {
                logger.debug('Creating title for work in progress show');
                return 'Work In Progress Show';
            }

            if (note.includes('secret')) {
                logger.debug('Creating title for secret show');
                return 'Secret Show';
            }

            if (note.includes('guest')) {
                logger.debug('Creating title for guest show');
                return 'Guest Show';
            }
        }

        // If it's a single comedian show, create a title
        if (show.comedians && show.comedians.length === 1) {
            const comedianName = show.comedians[0].name;
            logger.debug('Creating title for single comedian show:', `An Hour with ${comedianName}`);
            return `An Hour with ${comedianName}`;
        }

        logger.debug('No title extracted for show');
        return null;
    }

    extractShowDescription(show) {
        // Use the note field if available, otherwise generate based on show type
        if (show.note) {
            // Clean up the note field
            let note = show.note.replace(/IMPORTANT MESSAGE ABOUT THIS SHOW:\n\n/, '').trim();
            // Remove pricing information for cleaner description
            note = note.replace(/There is a \$\d+ cover plus a two-item minimum per person at this show\./, '').trim();
            return note;
        }

        const description = show.description.toLowerCase();
        if (description.includes('returns to')) {
            return 'A special return performance!';
        } else if (description.includes('an hour with')) {
            return 'A special one-hour performance!';
        } else if (description.includes('work in progress')) {
            return 'A show with a secret headliner!';
        } else if (description.includes('presents')) {
            return 'A special presentation!';
        } else if (description.includes('new joke night')) {
            return 'A special new joke night show!';
        } else if (description.includes('chemistry set')) {
            return 'The Chemistry Set - a special comedy show!';
        } else if (description.includes('hot soup comedy')) {
            return 'Hot Soup Comedy Show!';
        } else if (description.includes('brunch show')) {
            return 'The Sunday Brunch Show!';
        } else {
            return 'Special show with surprise performers!';
        }
    }

    formatTime(timeString) {
        // Convert "19:00:00" to "7:00 pm"
        const [hours, minutes] = timeString.split(':');
        const hour = parseInt(hours);
        const ampm = hour >= 12 ? 'pm' : 'am';
        const displayHour = hour > 12 ? hour - 12 : (hour === 0 ? 12 : hour);
        return `${displayHour}:${minutes} ${ampm}`;
    }
}

module.exports = ComedyCellarAPIClient;
