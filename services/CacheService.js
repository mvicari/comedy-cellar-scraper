const DatabaseService = require('./DatabaseService');
const logger = require('../utils/logger').child('CacheService');

class CacheService {
  constructor() {
    this.dbService = new DatabaseService();
    this.memoryCache = new Map();
    this.defaultTTL = 300000; // 5 minutes in milliseconds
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
          return cached.data;
        } else {
          this.memoryCache.delete(key);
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
        this.memoryCache.set(key, {
          data,
          expiresAt
        });
        logger.debug(`Stored in memory cache: ${key}`);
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
      // Remove from memory
      this.memoryCache.delete(key);
      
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
          this.memoryCache.delete(key);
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
      expired: cached.expiresAt <= Date.now()
    }));

    return {
      memory: {
        size: memorySize,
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
      
      // Pre-load venues
      await this.get(this.generateVenuesKey(), async () => {
        const dbService = new DatabaseService();
        return await dbService.getVenues();
      }, { ttl: 3600000 }); // 1 hour TTL for venues

      logger.info('Cache warm-up completed');
    } catch (error) {
      logger.error('Error warming up cache:', error);
    }
  }
}

module.exports = CacheService;
