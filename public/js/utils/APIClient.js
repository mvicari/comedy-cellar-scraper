/**
 * APIClient - Enhanced API client with retry logic and error handling
 */
class APIClient {
    constructor(baseURL = '') {
        this.baseURL = baseURL;
        this.defaultOptions = {
            timeout: 10000,
            retries: 3,
            retryDelay: 1000
        };
        this.requestQueue = new Map();
        this.rateLimitDelay = 0;
    }

    /**
     * Fetch with retry logic and exponential backoff
     */
    async fetchWithRetry(url, options = {}) {
        const config = { ...this.defaultOptions, ...options };
        const fullUrl = this.baseURL + url;
        
        // Check if request is already in progress
        if (this.requestQueue.has(fullUrl)) {
            return this.requestQueue.get(fullUrl);
        }

        const requestPromise = this._executeRequest(fullUrl, config);
        this.requestQueue.set(fullUrl, requestPromise);

        try {
            const result = await requestPromise;
            return result;
        } finally {
            this.requestQueue.delete(fullUrl);
        }
    }

    /**
     * Execute request with retry logic
     */
    async _executeRequest(url, config) {
        let lastError;
        
        for (let attempt = 0; attempt <= config.retries; attempt++) {
            try {
                // Apply rate limiting
                if (this.rateLimitDelay > 0) {
                    await this.delay(this.rateLimitDelay);
                }

                const controller = new AbortController();
                const timeoutId = setTimeout(() => controller.abort(), config.timeout);

                const response = await fetch(url, {
                    ...config,
                    signal: controller.signal,
                    headers: {
                        'Content-Type': 'application/json',
                        'Accept': 'application/json',
                        ...config.headers
                    }
                });

                clearTimeout(timeoutId);

                if (!response.ok) {
                    throw new Error(`HTTP ${response.status}: ${response.statusText}`);
                }

                const data = await response.json();
                
                // Reset rate limit delay on success
                this.rateLimitDelay = 0;
                
                return data;

            } catch (error) {
                lastError = error;
                
                // Don't retry on certain errors
                if (this._shouldNotRetry(error, attempt)) {
                    throw error;
                }

                // Calculate delay with exponential backoff
                const delay = this._calculateDelay(attempt, config.retryDelay);
                
                console.warn(`Request failed (attempt ${attempt + 1}/${config.retries + 1}):`, error.message);
                
                if (attempt < config.retries) {
                    console.log(`Retrying in ${delay}ms...`);
                    await this.delay(delay);
                }
            }
        }

        throw lastError;
    }

    /**
     * Check if request should not be retried
     */
    _shouldNotRetry(error, attempt) {
        // Don't retry on client errors (4xx) except 429 (rate limit)
        if (error.message.includes('HTTP 4') && !error.message.includes('HTTP 429')) {
            return true;
        }

        // Don't retry on abort
        if (error.name === 'AbortError') {
            return true;
        }

        // Don't retry on network errors after first attempt
        if (error.name === 'TypeError' && attempt > 0) {
            return true;
        }

        return false;
    }

    /**
     * Calculate delay with exponential backoff and jitter
     */
    _calculateDelay(attempt, baseDelay) {
        const exponentialDelay = baseDelay * Math.pow(2, attempt);
        const jitter = Math.random() * 0.1 * exponentialDelay;
        return Math.min(exponentialDelay + jitter, 30000); // Max 30 seconds
    }

    /**
     * Handle rate limiting
     */
    handleRateLimit(retryAfter) {
        this.rateLimitDelay = parseInt(retryAfter) * 1000;
        console.warn(`Rate limited. Waiting ${retryAfter} seconds...`);
    }

    /**
     * Utility delay function
     */
    delay(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    /**
     * GET request
     */
    async get(url, options = {}) {
        return this.fetchWithRetry(url, { ...options, method: 'GET' });
    }

    /**
     * POST request
     */
    async post(url, data, options = {}) {
        return this.fetchWithRetry(url, {
            ...options,
            method: 'POST',
            body: JSON.stringify(data)
        });
    }

    /**
     * PUT request
     */
    async put(url, data, options = {}) {
        return this.fetchWithRetry(url, {
            ...options,
            method: 'PUT',
            body: JSON.stringify(data)
        });
    }

    /**
     * DELETE request
     */
    async delete(url, options = {}) {
        return this.fetchWithRetry(url, { ...options, method: 'DELETE' });
    }

    /**
     * Batch requests
     */
    async batch(requests) {
        const promises = requests.map(({ url, options }) => 
            this.fetchWithRetry(url, options)
        );

        return Promise.allSettled(promises);
    }

    /**
     * Cancel all pending requests
     */
    cancelAll() {
        this.requestQueue.clear();
    }

    /**
     * Get request queue status
     */
    getQueueStatus() {
        return {
            pending: this.requestQueue.size,
            rateLimitDelay: this.rateLimitDelay
        };
    }
}

// Export for use in other modules
if (typeof module !== 'undefined' && module.exports) {
    module.exports = APIClient;
}


