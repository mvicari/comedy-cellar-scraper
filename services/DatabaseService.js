const { db } = require('../db/config');
const {
    shows,
    comedians,
    showComedians,
    venues,
    analytics,
    cache,
    settings
} = require('../db/schema');
const { eq, and, gte, lte, desc, asc, sql } = require('drizzle-orm');
const logger = require('../utils/logger').child('DatabaseService');
const zlib = require('zlib');
const { promisify } = require('util');

const gzip = promisify(zlib.gzip);
const gunzip = promisify(zlib.gunzip);

let instance = null;

class DatabaseService {
    /**
     * Get the singleton instance of DatabaseService
     * @returns {DatabaseService} The singleton instance
     */
    static getInstance() {
        if (!instance) {
            instance = new DatabaseService();
        }
        return instance;
    }

    constructor(databaseInstance) {
        // Return existing singleton instance if no custom db provided
        if (!databaseInstance && instance) {
            return instance;
        }
        this.db = databaseInstance || db;
        // Store as singleton only if using default db
        if (!databaseInstance) {
            instance = this;
        }

        // Initialize query result cache
        this.queryCache = new Map();
        this.queryCacheTTL = 30000; // 30 seconds default TTL
        this.maxQueryCacheSize = 50; // Max cached queries
    }

    /**
     * Generate cache key for query filters
     * @param {Object} filters - Query filters
     * @returns {string} Cache key
     * @private
     */
    _generateQueryCacheKey(filters) {
        return JSON.stringify(filters);
    }

    /**
     * Get cached query result if valid
     * @param {string} key - Cache key
     * @returns {Array|null} Cached result or null
     * @private
     */
    _getCachedQuery(key) {
        const cached = this.queryCache.get(key);
        if (!cached) return null;

        if (Date.now() - cached.timestamp > this.queryCacheTTL) {
            this.queryCache.delete(key);
            return null;
        }

        return cached.data;
    }

    /**
     * Cache query result
     * @param {string} key - Cache key
     * @param {Array} data - Query result data
     * @private
     */
    _cacheQueryResult(key, data) {
        // Enforce max cache size using LRU (delete oldest)
        if (this.queryCache.size >= this.maxQueryCacheSize) {
            const oldestKey = this.queryCache.keys().next().value;
            this.queryCache.delete(oldestKey);
        }

        this.queryCache.set(key, {
            data,
            timestamp: Date.now()
        });
    }

    /**
     * Invalidate query cache for shows
     * Call this when shows are modified
     */
    invalidateShowsCache() {
        // This cache currently contains only getShows results. Clearing it avoids
        // stale unfiltered and city-filtered results whose serialized keys do not
        // contain the previous heuristic's "shows", "date", or "venue" strings.
        this.queryCache.clear();
        logger.debug('Invalidated shows query cache');
    }

    /**
     * Get query cache statistics
     * @returns {Object} Cache stats
     */
    getQueryCacheStats() {
        return {
            size: this.queryCache.size,
            maxSize: this.maxQueryCacheSize,
            ttl: this.queryCacheTTL,
            entries: Array.from(this.queryCache.keys())
        };
    }

    /**
     * Save multiple shows to database in a transaction
     * @param {Array<Object>} showsData - Array of show objects to save
     * @returns {Promise<Array<Object>>} Array of saved show objects
     * @throws {Error} If database insert fails
     */
    async saveShows(showsData) {
        try {
            const now = new Date().toISOString();

            const showsToInsert = showsData.map(showData => ({
                ...showData,
                id: showData.id || this.generateShowId(showData),
                lastUpdated: now,
                updatedAt: now
            }));

            const results = await this.db.insert(shows)
                .values(showsToInsert)
                .onConflictDoUpdate({
                    target: shows.id,
                    set: {
                        date: sql`excluded.date`,
                        displayDate: sql`excluded.display_date`,
                        time: sql`excluded.time`,
                        venue: sql`excluded.venue`,
                        location: sql`excluded.location`,
                        city: sql`excluded.city`,
                        cityCode: sql`excluded.city_code`,
                        showTitle: sql`excluded.show_title`,
                        title: sql`excluded.title`,
                        showDescription: sql`excluded.show_description`,
                        note: sql`excluded.note`,
                        isSpecialShow: sql`excluded.is_special_show`,
                        soldout: sql`excluded.soldout`,
                        almostSoldOut: sql`excluded.almost_sold_out`,
                        mint: sql`excluded.mint`,
                        cover: sql`excluded.cover`,
                        coverPrice: sql`excluded.cover_price`,
                        available: sql`excluded.available`,
                        max: sql`excluded.max`,
                        reservationUrl: sql`excluded.reservation_url`,
                        forwardUrl: sql`excluded.forward_url`,
                        website: sql`excluded.website`,
                        externalUrl: sql`excluded.external_url`,
                        url: sql`excluded.url`,
                        roomId: sql`excluded.room_id`,
                        timestamp: sql`excluded.timestamp`,
                        dataSource: sql`excluded.data_source`,
                        updatedAt: now
                    }
                })
                .returning();

            // Invalidate query cache since data has changed
            this.invalidateShowsCache();

            return results;
        } catch (error) {
            logger.error('Error saving shows:', error);
            throw error;
        }
    }

    /**
     * Get shows from database with optional filters
     * @param {Object} filters - Filter options
     * @param {string} filters.date - Filter by exact date
     * @param {string} filters.venue - Filter by venue name
     * @param {string} filters.city - Filter by city name
     * @param {string} filters.fromDate - Filter by date >= this value
     * @param {string} filters.toDate - Filter by date <= this value
     * @param {number} filters.limit - Limit number of results
     * @param {number} filters.offset - Offset for pagination
     * @param {boolean} filters.useCache - Whether to use query cache (default: true)
     * @returns {Promise<Array>} Array of show objects
     * @throws {Error} If database query fails
     */
    async getShows(filters = {}) {
        const { useCache = true, ...queryFilters } = filters;

        try {
            // Check cache if enabled
            if (useCache) {
                const cacheKey = this._generateQueryCacheKey({ method: 'getShows', filters: queryFilters });
                const cached = this._getCachedQuery(cacheKey);
                if (cached) {
                    logger.debug('Query cache hit for getShows');
                    return cached;
                }
            }

            let query = this.db.select().from(shows);
            const conditions = [];

            if (queryFilters.date) {
                conditions.push(eq(shows.date, queryFilters.date));
            }

            if (queryFilters.venue) {
                conditions.push(eq(shows.venue, queryFilters.venue));
            }

            if (queryFilters.city) {
                conditions.push(eq(shows.city, queryFilters.city));
            }

            if (queryFilters.fromDate) {
                conditions.push(gte(shows.date, queryFilters.fromDate));
            }

            if (queryFilters.toDate) {
                conditions.push(lte(shows.date, queryFilters.toDate));
            }

            if (conditions.length > 0) {
                query = query.where(and(...conditions));
            }

            query = query.orderBy(asc(shows.date), asc(shows.time));

            if (queryFilters.limit) {
                query = query.limit(queryFilters.limit);
            }

            if (queryFilters.offset) {
                query = query.offset(queryFilters.offset);
            }

            const results = await query;

            // Cache the result if caching is enabled
            if (useCache) {
                const cacheKey = this._generateQueryCacheKey({ method: 'getShows', filters: queryFilters });
                this._cacheQueryResult(cacheKey, results);
            }

            return results;
        } catch (error) {
            logger.error('Error getting shows:', error);
            throw error;
        }
    }

    /**
     * Get a single show by ID
     * @param {string} id - Show ID
     * @returns {Promise<Object|null>} Show object or null if not found
     * @throws {Error} If database query fails
     */
    async getShowById(id) {
        try {
            const result = await this.db
                .select()
                .from(shows)
                .where(eq(shows.id, id))
                .limit(1);

            return result[0] || null;
        } catch (error) {
            logger.error('Error getting show by ID:', error);
            throw error;
        }
    }

    // Comedian operations
    async saveComedian(comedianData) {
        try {
            const result = await this.db
                .insert(comedians)
                .values({
                    ...comedianData,
                    updatedAt: new Date().toISOString()
                })
                .onConflictDoUpdate({
                    target: comedians.name,
                    set: {
                        ...comedianData,
                        updatedAt: new Date().toISOString()
                    }
                })
                .returning();

            return result[0];
        } catch (error) {
            logger.error('Error saving comedian:', error);
            throw error;
        }
    }

    async getComedians(search = '') {
        try {
            let query = this.db.select().from(comedians);

            if (search) {
                // Escape LIKE special characters to prevent LIKE injection
                // Drizzle uses parameterized queries for all operations
                const escapedSearch = this.escapeLikePattern(search);
                query = query.where(sql`${comedians.name} LIKE ${`%${escapedSearch}%`} ESCAPE '\\'`);
            }

            return await query.orderBy(desc(comedians.popularity), asc(comedians.name));
        } catch (error) {
            logger.error('Error getting comedians:', error);
            throw error;
        }
    }

    // Show-Comedian relationship operations
    async linkShowComedian(showId, comedianId, order = 0, isHeadliner = false) {
        try {
            const result = await this.db
                .insert(showComedians)
                .values({
                    showId,
                    comedianId,
                    order,
                    isHeadliner
                })
                .onConflictDoNothing()
                .returning();

            return result[0];
        } catch (error) {
            logger.error('Error linking show-comedian:', error);
            throw error;
        }
    }

    async getShowWithComedians(showId) {
        try {
            const showResult = await this.db
                .select({
                    show: shows,
                    comedian: comedians,
                    order: showComedians.order,
                    isHeadliner: showComedians.isHeadliner
                })
                .from(shows)
                .leftJoin(showComedians, eq(shows.id, showComedians.showId))
                .leftJoin(comedians, eq(showComedians.comedianId, comedians.id))
                .where(eq(shows.id, showId))
                .orderBy(asc(showComedians.order));

            if (showResult.length === 0) return null;

            const show = showResult[0].show;
            const showComediansList = showResult
                .filter(row => row.comedian)
                .map(row => ({
                    ...row.comedian,
                    order: row.order,
                    isHeadliner: row.isHeadliner
                }));

            return {
                ...show,
                comedians: showComediansList
            };
        } catch (error) {
            logger.error('Error getting show with comedians:', error);
            throw error;
        }
    }

    // Venue operations
    async saveVenue(venueData) {
        try {
            const result = await this.db
                .insert(venues)
                .values({
                    ...venueData,
                    updatedAt: new Date().toISOString()
                })
                .onConflictDoUpdate({
                    target: venues.key,
                    set: {
                        ...venueData,
                        updatedAt: new Date().toISOString()
                    }
                })
                .returning();

            return result[0];
        } catch (error) {
            logger.error('Error saving venue:', error);
            throw error;
        }
    }

    async getVenues() {
        try {
            return await this.db
                .select()
                .from(venues)
                .where(eq(venues.isActive, true))
                .orderBy(asc(venues.name));
        } catch (error) {
            logger.error('Error getting venues:', error);
            throw error;
        }
    }

    // Analytics operations
    async saveAnalytics(analyticsData) {
        try {
            const result = await this.db
                .insert(analytics)
                .values(analyticsData)
                .returning();

            return result[0];
        } catch (error) {
            logger.error('Error saving analytics:', error);
            throw error;
        }
    }

    async getAnalytics(filters = {}) {
        try {
            let query = this.db.select().from(analytics);
            const conditions = [];

            if (filters.sessionId) {
                conditions.push(eq(analytics.sessionId, filters.sessionId));
            }

            if (filters.event) {
                conditions.push(eq(analytics.event, filters.event));
            }

            if (filters.fromTime) {
                conditions.push(gte(analytics.timestamp, filters.fromTime));
            }

            if (filters.toTime) {
                conditions.push(lte(analytics.timestamp, filters.toTime));
            }

            if (conditions.length > 0) {
                query = query.where(and(...conditions));
            }

            query = query.orderBy(desc(analytics.timestamp));

            if (filters.limit) {
                query = query.limit(filters.limit);
            }

            return await query;
        } catch (error) {
            logger.error('Error getting analytics:', error);
            throw error;
        }
    }

    // Cache operations with compression
    async setCache(key, data, expiresAt, source = 'api', metadata = null) {
        try {
            // Serialize data to JSON
            const jsonData = JSON.stringify(data);

            // Compress using gzip
            const compressed = await gzip(Buffer.from(jsonData, 'utf8'));

            const result = await this.db
                .insert(cache)
                .values({
                    key,
                    data: compressed,
                    expiresAt,
                    source,
                    metadata: metadata ? JSON.stringify(metadata) : null,
                    updatedAt: new Date().toISOString()
                })
                .onConflictDoUpdate({
                    target: cache.key,
                    set: {
                        data: compressed,
                        expiresAt,
                        source,
                        metadata: metadata ? JSON.stringify(metadata) : null,
                        updatedAt: new Date().toISOString()
                    }
                })
                .returning();

            // Log compression stats occasionally
            if (Math.random() < 0.01) { // 1% sampling
                const compressionRatio = ((jsonData.length - compressed.length) / jsonData.length * 100).toFixed(1);
                logger.debug(`Cache compression ratio: ${compressionRatio}% (${jsonData.length} -> ${compressed.length} bytes)`);
            }

            return result[0];
        } catch (error) {
            logger.error('Error setting cache:', error);
            throw error;
        }
    }

    async getCache(key) {
        try {
            const result = await this.db
                .select()
                .from(cache)
                .where(eq(cache.key, key))
                .limit(1);

            if (!result[0]) return null;

            const cacheEntry = result[0];

            // Check if expired
            if (cacheEntry.expiresAt < Date.now()) {
                await this.deleteCache(key);
                return null;
            }

            // Decompress data using gunzip
            const decompressed = await gunzip(cacheEntry.data);
            const data = JSON.parse(decompressed.toString('utf8'));

            return {
                ...cacheEntry,
                data,
                metadata: cacheEntry.metadata ? JSON.parse(cacheEntry.metadata) : null
            };
        } catch (error) {
            logger.error('Error getting cache:', error);
            // Attempt to return uncompressed data for backward compatibility
            try {
                const result = await this.db
                    .select()
                    .from(cache)
                    .where(eq(cache.key, key))
                    .limit(1);

                if (result[0]) {
                    const data = JSON.parse(result[0].data.toString('utf8'));
                    return { ...result[0], data };
                }
            } catch (fallbackError) {
                logger.error('Fallback cache read failed:', fallbackError);
            }
            return null;
        }
    }

    async deleteCache(key) {
        try {
            await this.db
                .delete(cache)
                .where(eq(cache.key, key));
        } catch (error) {
            logger.error('Error deleting cache:', error);
        }
    }

    async clearExpiredCache() {
        try {
            const result = await this.db
                .delete(cache)
                .where(lte(cache.expiresAt, Date.now()));

            return result.changes || 0;
        } catch (error) {
            logger.error('Error clearing expired cache:', error);
            return 0;
        }
    }

    // Settings operations
    async setSetting(key, value, type = 'string', description = null, isPublic = false) {
        try {
            const result = await this.db
                .insert(settings)
                .values({
                    key,
                    value: typeof value === 'string' ? value : JSON.stringify(value),
                    type,
                    description,
                    isPublic,
                    updatedAt: new Date().toISOString()
                })
                .onConflictDoUpdate({
                    target: settings.key,
                    set: {
                        value: typeof value === 'string' ? value : JSON.stringify(value),
                        type,
                        description,
                        isPublic,
                        updatedAt: new Date().toISOString()
                    }
                })
                .returning();

            return result[0];
        } catch (error) {
            logger.error('Error setting setting:', error);
            throw error;
        }
    }

    async getSetting(key) {
        try {
            const result = await this.db
                .select()
                .from(settings)
                .where(eq(settings.key, key))
                .limit(1);

            if (!result[0]) return null;

            const setting = result[0];
            let value = setting.value;

            // Parse value based on type
            switch (setting.type) {
            case 'number':
                value = Number(value);
                break;
            case 'boolean':
                value = value === 'true';
                break;
            case 'json':
                value = JSON.parse(value);
                break;
            default:
                // string - no conversion needed
                break;
            }

            return {
                ...setting,
                value
            };
        } catch (error) {
            logger.error('Error getting setting:', error);
            return null;
        }
    }

    // Utility methods
    escapeLikePattern(value) {
        return value.replace(/[\\%_]/g, '\\$&');
    }

    generateShowId(show) {
        const date = show.displayDate || show.date || '';
        const time = (show.time || '').replace(/[^\w]/g, '').toLowerCase();
        const venue = (show.venue || '').replace(/[^\w]/g, '').toLowerCase();
        return `${date}-${time}-${venue}`;
    }

    async getStats() {
        try {
            const [showCount] = await this.db
                .select({ count: sql`count(*)` })
                .from(shows);

            const [comedianCount] = await this.db
                .select({ count: sql`count(*)` })
                .from(comedians);

            const [venueCount] = await this.db
                .select({ count: sql`count(*)` })
                .from(venues);

            const [analyticsCount] = await this.db
                .select({ count: sql`count(*)` })
                .from(analytics);

            return {
                shows: showCount.count,
                comedians: comedianCount.count,
                venues: venueCount.count,
                analytics: analyticsCount.count
            };
        } catch (error) {
            logger.error('Error getting stats:', error);
            return { shows: 0, comedians: 0, venues: 0, analytics: 0 };
        }
    }
}

module.exports = DatabaseService;
