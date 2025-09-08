/**
 * Comedy Cellar API Client Service
 * Handles all interactions with the Comedy Cellar API
 */
const axios = require('axios');
const config = require('../config');

class ComedyCellarAPIClient {
    constructor() {
        this.baseURL = config.api.comedyCellar.apiUrl;
        this.headers = {
            'Content-Type': 'application/json',
            'Accept': '*/*',
            'Accept-Encoding': 'gzip, deflate, br, zstd',
            'Accept-Language': 'en-US,en;q=0.9',
            'Origin': 'https://www.comedycellar.com',
            'Referer': 'https://www.comedycellar.com/reservations-newyork/',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/139.0.0.0 Safari/537.36',
            'Cache-Control': 'no-cache',
            'Pragma': 'no-cache',
            'Sec-Fetch-Dest': 'empty',
            'Sec-Fetch-Mode': 'cors',
            'Sec-Fetch-Site': 'same-origin',
            'Sec-Ch-Ua': '"Chromium";v="139", "Not;A=Brand";v="99"',
            'Sec-Ch-Ua-Mobile': '?0',
            'Sec-Ch-Ua-Platform': '"Windows"',
            'Priority': 'u=1, i',
            'DNT': '1',
            'Connection': 'keep-alive',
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
            minDelayBetweenRequests: 1000,
            adaptiveDelay: 1000,
            maxDelay: 10000,
            backoffMultiplier: 1.5,
            jitterRange: 0.3
        };

        this.circuitBreaker = {
            state: 'CLOSED',
            failureCount: 0,
            failureThreshold: 5,
            recoveryTimeout: 30000,
            lastFailureTime: null,
            successCount: 0,
            successThreshold: 3
        };

        // Fallback optimization
        this.fallbackOptimizer = {
            dateSuccessRate: new Map(),
            lastFallbackTime: null,
            fallbackCooldown: 60000,
            qualityThreshold: 0.8,
            hybridMode: false,
            dataComparison: {
                apiDataQuality: 0,
                webScrapingQuality: 0,
                lastComparison: null
            }
        };
    }

    /**
     * Get shows for a specific date
     * @param {string} date - Date in YYYY-MM-DD format
     * @param {number} retryCount - Current retry attempt
     * @returns {Promise<Array>} Array of shows
     */
    async getShowsForDate(date, retryCount = 0) {
        const maxRetries = config.scraper.maxRetries;
        const baseDelay = config.scraper.retryDelay;

        try {
            console.log(`Attempting to fetch shows from Comedy Cellar API for date: ${date} (attempt ${retryCount + 1}/${maxRetries + 1})`);

            // Check circuit breaker
            if (this.circuitBreaker.state === 'OPEN') {
                if (Date.now() - this.circuitBreaker.lastFailureTime < this.circuitBreaker.recoveryTimeout) {
                    throw new Error('Circuit breaker is OPEN - API temporarily unavailable');
                } else {
                    this.circuitBreaker.state = 'HALF_OPEN';
                    console.log('Circuit breaker moving to HALF_OPEN state');
                }
            }

            // Apply rate limiting
            await this._applyRateLimiting();

            const response = await axios.post(
                `${this.baseURL}/getShows.php`,
                { date },
                {
                    headers: this.headers,
                    timeout: config.api.comedyCellar.timeout,
                    maxRedirects: 5
                }
            );

            // Update session cookies
            if (response.headers['set-cookie']) {
                this.sessionCookies = response.headers['set-cookie'];
                this.lastSessionTime = Date.now();
                this.sessionExpiry = Date.now() + (24 * 60 * 60 * 1000); // 24 hours
                this.sessionHealth.isValid = true;
                this.sessionHealth.lastHealthCheck = Date.now();
                this.sessionHealth.consecutiveFailures = 0;
            }

            this.apiStats.totalRequests++;
            this.apiStats.successfulRequests++;
            this.apiStats.lastSuccess = new Date().toISOString();
            this.apiStats.successRate = (this.apiStats.successfulRequests / this.apiStats.totalRequests) * 100;

            // Update circuit breaker on success
            if (this.circuitBreaker.state === 'HALF_OPEN') {
                this.circuitBreaker.successCount++;
                if (this.circuitBreaker.successCount >= this.circuitBreaker.successThreshold) {
                    this.circuitBreaker.state = 'CLOSED';
                    this.circuitBreaker.failureCount = 0;
                    this.circuitBreaker.successCount = 0;
                    console.log('Circuit breaker CLOSED - API recovered');
                }
            }

            // Update rate limiter on success
            this._updateRateLimiter(true);

            // Update fallback optimizer
            this._updateFallbackOptimizer(date, true);

            return response.data;

        } catch (error) {
            this.apiStats.totalRequests++;
            this.apiStats.failedRequests++;
            this.apiStats.lastFailure = new Date().toISOString();
            this.apiStats.successRate = (this.apiStats.successfulRequests / this.apiStats.totalRequests) * 100;

            console.error(`API request failed for date ${date}:`, error.message);

            // Update circuit breaker on failure
            this._handleCircuitBreakerFailure();

            // Update rate limiter on failure
            this._updateRateLimiter(false);

            // Update fallback optimizer
            this._updateFallbackOptimizer(date, false);

            // Retry logic
            if (retryCount < maxRetries) {
                const delay = baseDelay * Math.pow(2, retryCount) + Math.random() * 1000;
                console.log(`Retrying in ${delay}ms... (attempt ${retryCount + 2}/${maxRetries + 1})`);
                await this._delay(delay);
                return this.getShowsForDate(date, retryCount + 1);
            }

            throw error;
        }
    }

    /**
     * Apply rate limiting delays
     * @private
     */
    async _applyRateLimiting() {
        const now = Date.now();
        const timeSinceLastRequest = now - this.rateLimiter.lastRequestTime;

        if (timeSinceLastRequest < this.rateLimiter.adaptiveDelay) {
            const waitTime = this.rateLimiter.adaptiveDelay - timeSinceLastRequest;
            await this._delay(waitTime);
        }

        this.rateLimiter.lastRequestTime = Date.now();
    }

    /**
     * Update rate limiter based on request success/failure
     * @private
     * @param {boolean} success - Whether the request was successful
     */
    _updateRateLimiter(success) {
        if (success) {
            // Gradually reduce delay on success
            this.rateLimiter.adaptiveDelay = Math.max(
                this.rateLimiter.minDelayBetweenRequests,
                this.rateLimiter.adaptiveDelay * 0.9
            );
        } else {
            // Increase delay on failure with jitter
            const jitter = (Math.random() - 0.5) * 2 * this.rateLimiter.jitterRange;
            this.rateLimiter.adaptiveDelay = Math.min(
                this.rateLimiter.maxDelay,
                this.rateLimiter.adaptiveDelay * this.rateLimiter.backoffMultiplier * (1 + jitter)
            );
        }
    }

    /**
     * Handle circuit breaker failure
     * @private
     */
    _handleCircuitBreakerFailure() {
        this.circuitBreaker.failureCount++;
        this.circuitBreaker.lastFailureTime = Date.now();

        if (this.circuitBreaker.failureCount >= this.circuitBreaker.failureThreshold) {
            this.circuitBreaker.state = 'OPEN';
            console.log('Circuit breaker OPENED - API failures exceeded threshold');
        }
    }

    /**
     * Update fallback optimizer with request results
     * @private
     * @param {string} date - Date string
     * @param {boolean} success - Whether the request was successful
     */
    _updateFallbackOptimizer(date, success) {
        const current = this.fallbackOptimizer.dateSuccessRate.get(date) || { total: 0, success: 0 };
        current.total++;

        if (success) {
            current.success++;
        }

        this.fallbackOptimizer.dateSuccessRate.set(date, current);
    }

    /**
     * Utility delay function
     * @private
     * @param {number} ms - Milliseconds to delay
     */
    _delay(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    /**
     * Get API statistics
     * @returns {Object} API statistics
     */
    getStats() {
        return {
            ...this.apiStats,
            circuitBreakerState: this.circuitBreaker.state,
            currentDelay: this.rateLimiter.adaptiveDelay,
            sessionValid: this.sessionHealth.isValid
        };
    }

    /**
     * Reset API client state
     */
    reset() {
        this.apiStats = {
            totalRequests: 0,
            successfulRequests: 0,
            failedRequests: 0,
            lastSuccess: null,
            lastFailure: null,
            successRate: 0
        };

        this.circuitBreaker = {
            state: 'CLOSED',
            failureCount: 0,
            failureThreshold: 5,
            recoveryTimeout: 30000,
            lastFailureTime: null,
            successCount: 0,
            successThreshold: 3
        };

        this.rateLimiter.adaptiveDelay = this.rateLimiter.minDelayBetweenRequests;
        console.log('API client state reset');
    }
}

module.exports = ComedyCellarAPIClient;

