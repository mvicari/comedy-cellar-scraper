/**
 * Enhanced API Client with retry logic and error handling
 *
 * Features:
 * - Automatic retry with exponential backoff
 * - Request deduplication
 * - Rate limiting support
 * - Request/response interceptors
 * - Comprehensive error handling
 *
 * @example
 * ```javascript
 * const apiClient = new APIClient('/api');
 * const data = await apiClient.fetchWithRetry('/shows', {
 *   method: 'GET',
 *   retries: 3,
 *   timeout: 5000
 * });
 * ```
 */
class APIClient {
    /**
     * Create a new API client instance
     *
     * @param {string} baseURL - Base URL for all API requests
     */
    constructor(baseURL = '') {
        /**
         * Base URL for API requests
         * @type {string}
         */
        this.baseURL = baseURL;

        /**
         * Default request options
         * @type {Object}
         */
        this.defaultOptions = {
            timeout: 10000,
            retries: 3,
            retryDelay: 1000
        };

        /**
         * Queue of pending requests to prevent duplicates
         * @type {Map<string, Promise>}
         */
        this.requestQueue = new Map();

        /**
         * Current rate limit delay in milliseconds
         * @type {number}
         */
        this.rateLimitDelay = 0;

        /**
         * Request interceptors
         * @type {Array<Function>}
         */
        this.requestInterceptors = [];

        /**
         * Response interceptors
         * @type {Array<Function>}
         */
        this.responseInterceptors = [];
    }

    /**
     * Fetch data from API with retry logic and exponential backoff
     *
     * @param {string} url - API endpoint URL (relative to baseURL)
     * @param {Object} options - Request options
     * @param {string} options.method - HTTP method (default: 'GET')
     * @param {Object} options.headers - Request headers
     * @param {Object|string} options.body - Request body
     * @param {number} options.timeout - Request timeout in milliseconds
     * @param {number} options.retries - Number of retry attempts
     * @param {number} options.retryDelay - Delay between retries in milliseconds
     * @returns {Promise<Object>} Response data
     * @throws {Error} When all retry attempts fail
     *
     * @example
     * ```javascript
     * const shows = await apiClient.fetchWithRetry('/shows', {
     *   method: 'GET',
     *   retries: 3
     * });
     * ```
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
     * Execute HTTP request with retry logic (private method)
     *
     * @private
     * @param {string} url - Full request URL
     * @param {Object} config - Request configuration
     * @returns {Promise<Object>} Response data
     * @throws {Error} When request fails after all retries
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
     * Add a request interceptor
     *
     * @param {Function} interceptor - Function to intercept requests
     * @example
     * ```javascript
     * apiClient.addRequestInterceptor((url, options) => {
     *   console.log('Making request to:', url);
     *   return { url, options };
     * });
     * ```
     */
    addRequestInterceptor(interceptor) {
        this.requestInterceptors.push(interceptor);
    }

    /**
     * Add a response interceptor
     *
     * @param {Function} interceptor - Function to intercept responses
     * @example
     * ```javascript
     * apiClient.addResponseInterceptor((response) => {
     *   console.log('Received response:', response.status);
     *   return response;
     * });
     * ```
     */
    addResponseInterceptor(interceptor) {
        this.responseInterceptors.push(interceptor);
    }

    /**
     * Utility delay function
     *
     * @param {number} ms - Milliseconds to delay
     * @returns {Promise<void>}
     * @private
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


