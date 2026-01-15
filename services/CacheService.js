const DatabaseService = require('./DatabaseService');
const logger = require('../utils/logger').child('CacheService');

class CacheService {
    constructor(options = {}) {
        this.dbService = DatabaseService.getInstance();
        this.memoryCache = new Map();
        this.cacheAccessOrder = new Map(); // Track access order for LRU (Map maintains insertion order)
        this.defaultTTL = 300000; // 5 minutes in milliseconds

        // Cache size limits
        this.maxCacheEntries = options.maxEntries || 100; // Maximum number of cache entries
        this.maxCacheSizeMB = options.maxSizeMB || 50; // Maximum memory size in MB
        this.currentCacheSize = 0; // Current memory usage in bytes

        // Periodic cleanup interval
        this.cleanupInterval = null;
        this.cleanupIntervalMs = options.cleanupIntervalMs || 300000; // Default 5 minutes

        // Start periodic cleanup
        this._startCleanup();
    }

    /**
     * Start periodic cleanup interval
     */
    _startCleanup() {
        // Clear existing interval if any
        if (this.cleanupInterval) {
            clearInterval(this.cleanupInterval);
        }

        this.cleanupInterval = setInterval(async () => {
            await this.clearExpired();
        }, this.cleanupIntervalMs);

        logger.info('Started periodic cache cleanup interval');
    }

    /**
     * Stop periodic cleanup interval
     */
    _stopCleanup() {
        if (this.cleanupInterval) {
            clearInterval(this.cleanupInterval);
            this.cleanupInterval = null;
            logger.info('Stopped periodic cache cleanup interval');
        }
    }

    // Move key to end of LRU order (most recently used) - O(1) operation
    _touchLRU(key) {
        this.cacheAccessOrder.delete(key);
        this.cacheAccessOrder.set(key, true);
    }

    // Remove key from LRU tracking - O(1) operation
    _removeLRU(key) {
        this.cacheAccessOrder.delete(key);
    }

    // Get oldest key (first in Map) - O(1) operation
    _getOldestKey() {
        return this.cacheAccessOrder.keys().next().value;
    }

    /**
   * Estimate size of a value in bytes (rough approximation)
   * @param {any} value - Value to measure
   * @returns {number} Approximate size in bytes
   */
    estimateSize(value) {
        try {
            return JSON.stringify(value).length * 2; // UTF-16 encoding estimate
        } catch (e) {
            return 1024; // Default 1KB if JSON.stringify fails
        }
    }

    /**
   * Enforce cache size limits by evicting oldest entries (LRU)
   */
    enforceCacheLimits() {
        const maxSizeBytes = this.maxCacheSizeMB * 1024 * 1024;

        // Evict by entry count
        while (this.memoryCache.size > this.maxCacheEntries && this.cacheAccessOrder.size > 0) {
            const oldestKey = this._getOldestKey();
            if (oldestKey && this.memoryCache.has(oldestKey)) {
                const cached = this.memoryCache.get(oldestKey);
                this.currentCacheSize -= this.estimateSize(cached.data);
                this.memoryCache.delete(oldestKey);
                this._removeLRU(oldestKey);
                logger.debug(`Evicted cache entry due to count limit: ${oldestKey}`);
            } else {
                this._removeLRU(oldestKey);
            }
        }

        // Evict by size
        while (this.currentCacheSize > maxSizeBytes && this.cacheAccessOrder.size > 0) {
            const oldestKey = this._getOldestKey();
            if (oldestKey && this.memoryCache.has(oldestKey)) {
                const cached = this.memoryCache.get(oldestKey);
                this.currentCacheSize -= this.estimateSize(cached.data);
                this.memoryCache.delete(oldestKey);
                this._removeLRU(oldestKey);
                logger.debug(`Evicted cache entry due to size limit: ${oldestKey}`);
            } else {
                this._removeLRU(oldestKey);
            }
        }
    }

    /**
   * Get cached data with fallback to database
   * @param {string} key - Cache key
   * @param {Function} fallbackFn - Function to execute if cache miss
   * @param {Object} options - Cache options
   * @returns {Promise<any>} Cached or fresh data
   */
    async get(key, fallbackFn = null, options = {}) {
        const {
            ttl = this.defaultTTL,
            useMemory = true,
            useDatabase = true,
            source = 'cache'
        } = options;

        try {
            // Check memory cache first
            if (useMemory && this.memoryCache.has(key)) {
                const cached = this.memoryCache.get(key);
                if (cached.expiresAt > Date.now()) {
                    logger.debug(`Memory cache hit: ${key}`);
                    this._touchLRU(key);
                    return cached.data;
                } else {
                    this.memoryCache.delete(key);
                    this._removeLRU(key);
                }
            }

            // Check database cache
            if (useDatabase) {
                const dbCached = await this.dbService.getCache(key);
                if (dbCached) {
                    logger.debug(`Database cache hit: ${key}`);

                    // Also store in memory for faster access
                    if (useMemory) {
                        this.memoryCache.set(key, {
                            data: dbCached.data,
                            expiresAt: dbCached.expiresAt
                        });
                    }

                    return dbCached.data;
                }
            }

            // Cache miss - execute fallback function if provided
            if (fallbackFn && typeof fallbackFn === 'function') {
                logger.debug(`Cache miss, executing fallback: ${key}`);
                const freshData = await fallbackFn();

                if (freshData !== null && freshData !== undefined) {
                    await this.set(key, freshData, { ttl, source, useMemory, useDatabase });
                }

                return freshData;
            }

            return null;
        } catch (error) {
            logger.error(`Error getting cache for key ${key}:`, error);

            // Try fallback on error
            if (fallbackFn && typeof fallbackFn === 'function') {
                try {
                    return await fallbackFn();
                } catch (fallbackError) {
                    logger.error(`Fallback function failed for key ${key}:`, fallbackError);
                    return null;
                }
            }

            return null;
        }
    }

    /**
   * Set data in cache
   * @param {string} key - Cache key
   * @param {any} data - Data to cache
   * @param {Object} options - Cache options
   */
    async set(key, data, options = {}) {
        const {
            ttl = this.defaultTTL,
            useMemory = true,
            useDatabase = true,
            source = 'cache',
            metadata = null
        } = options;

        const expiresAt = Date.now() + ttl;

        try {
            // Store in memory cache
            if (useMemory) {
                // Track size and add to access order
                const size = this.estimateSize(data);
                this.currentCacheSize += size;

                this._touchLRU(key);

                this.memoryCache.set(key, {
                    data,
                    expiresAt,
                    size
                });
                logger.debug(`Stored in memory cache: ${key} (${(size / 1024).toFixed(1)}KB)`);

                // Enforce cache limits
                this.enforceCacheLimits();
            }

            // Store in database cache
            if (useDatabase) {
                await this.dbService.setCache(key, data, expiresAt, source, metadata);
                logger.debug(`Stored in database cache: ${key}`);
            }
        } catch (error) {
            logger.error(`Error setting cache for key ${key}:`, error);
        }
    }

    /**
   * Delete from cache
   * @param {string} key - Cache key
   */
    async delete(key) {
        try {
            // Remove from memory and track size
            if (this.memoryCache.has(key)) {
                const cached = this.memoryCache.get(key);
                this.currentCacheSize -= cached.size || 0;
            }
            this.memoryCache.delete(key);
            this._removeLRU(key);

            // Remove from database
            await this.dbService.deleteCache(key);

            logger.debug(`Deleted from cache: ${key}`);
        } catch (error) {
            logger.error(`Error deleting cache for key ${key}:`, error);
        }
    }

    /**
   * Clear all expired cache entries
   */
    async clearExpired() {
        try {
            // Clear expired memory cache
            let memoryCleared = 0;
            const now = Date.now();

            for (const [key, cached] of this.memoryCache.entries()) {
                if (cached.expiresAt <= now) {
                    this.currentCacheSize -= cached.size || 0;
                    this.memoryCache.delete(key);
                    this._removeLRU(key);
                    memoryCleared++;
                }
            }

            // Clear expired database cache
            const dbCleared = await this.dbService.clearExpiredCache();

            logger.info(`Cleared expired cache - Memory: ${memoryCleared}, Database: ${dbCleared}`);

            return { memory: memoryCleared, database: dbCleared };
        } catch (error) {
            logger.error('Error clearing expired cache:', error);
            return { memory: 0, database: 0 };
        }
    }

    /**
   * Generate cache key for lineup data
   * @param {string} date - Date string
   * @param {string} location - Location filter
   * @returns {string} Cache key
   */
    generateLineupKey(date = '', location = '') {
        const parts = ['lineup'];
        if (date) parts.push(date);
        if (location) parts.push(location);
        return parts.join(':');
    }

    /**
   * Generate cache key for venue data
   * @returns {string} Cache key
   */
    generateVenuesKey() {
        return 'venues:all';
    }

    /**
   * Generate cache key for comedian data
   * @param {string} search - Search query
   * @returns {string} Cache key
   */
    generateComediansKey(search = '') {
        return search ? `comedians:search:${search}` : 'comedians:all';
    }

    /**
   * Get cache statistics
   * @returns {Object} Cache statistics
   */
    getStats() {
        const memorySize = this.memoryCache.size;
        const memoryEntries = Array.from(this.memoryCache.entries()).map(([key, cached]) => ({
            key,
            expiresAt: cached.expiresAt,
            expired: cached.expiresAt <= Date.now(),
            size: cached.size ? `${(cached.size / 1024).toFixed(1)}KB` : 'unknown'
        }));

        const maxSizeBytes = this.maxCacheSizeMB * 1024 * 1024;
        const usagePercent = ((this.currentCacheSize / maxSizeBytes) * 100).toFixed(1);

        return {
            memory: {
                count: memorySize,
                maxEntries: this.maxCacheEntries,
                size: `${(this.currentCacheSize / 1024 / 1024).toFixed(2)}MB / ${this.maxCacheSizeMB}MB`,
                usagePercent: parseFloat(usagePercent),
                entries: memoryEntries,
                expired: memoryEntries.filter(e => e.expired).length
            },
            defaultTTL: this.defaultTTL
        };
    }

    /**
   * Warm up cache with common data
   */
    async warmUp() {
        try {
            logger.info('Warming up cache...');

            logger.info('Cache warm-up completed');
        } catch (error) {
            logger.error('Error warming up cache:', error);
        }
    }
}

module.exports = CacheService;
