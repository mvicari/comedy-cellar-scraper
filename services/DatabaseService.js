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
const { eq, and, gte, lte, like, desc, asc, sql } = require('drizzle-orm');
const logger = require('../utils/logger').child('DatabaseService');

class DatabaseService {
    constructor(databaseInstance) {
        this.db = databaseInstance || db;
    }

    /**
   * Escape special characters in LIKE pattern to prevent LIKE injection
   * @param {string} value - Search value
   * @returns {string} Escaped search value
   */
    escapeLikePattern(value) {
        if (typeof value !== 'string') return value;
        // Escape SQL LIKE special characters: % and _
        return value.replace(/[%_]/g, (char) => `\\${char}`);
    }

    // Show operations
    async saveShow(showData) {
        try {
            // Generate ID if not provided
            const id = showData.id || this.generateShowId(showData);

            const showToInsert = {
                ...showData,
                id,
                lastUpdated: new Date().toISOString(),
                updatedAt: new Date().toISOString()
            };

            const result = await this.db
                .insert(shows)
                .values(showToInsert)
                .onConflictDoUpdate({
                    target: shows.id,
                    set: {
                        ...showToInsert,
                        updatedAt: new Date().toISOString()
                    }
                })
                .returning();

            return result[0];
        } catch (error) {
            logger.error('Error saving show:', error);
            throw error;
        }
    }

    async saveShows(showsData) {
        try {
            // Prepare all data first
            const showsToInsert = showsData.map(showData => {
                const id = showData.id || this.generateShowId(showData);
                return {
                    ...showData,
                    id,
                    lastUpdated: new Date().toISOString(),
                    updatedAt: new Date().toISOString()
                };
            });

            // Use transaction for better performance (one commit vs many)
            return this.db.transaction((tx) => {
                const results = [];
                for (const show of showsToInsert) {
                    const result = tx
                        .insert(shows)
                        .values(show)
                        .onConflictDoUpdate({
                            target: shows.id,
                            set: {
                                ...show,
                                updatedAt: new Date().toISOString()
                            }
                        })
                        .returning();

                    results.push(result[0]);
                }
                return results;
            });
        } catch (error) {
            logger.error('Error saving shows:', error);
            throw error;
        }
    }

    async getShows(filters = {}) {
        try {
            let query = this.db.select().from(shows);
            const conditions = [];

            if (filters.date) {
                conditions.push(eq(shows.date, filters.date));
            }

            if (filters.venue) {
                conditions.push(eq(shows.venue, filters.venue));
            }

            if (filters.city) {
                conditions.push(eq(shows.city, filters.city));
            }

            if (filters.fromDate) {
                conditions.push(gte(shows.date, filters.fromDate));
            }

            if (filters.toDate) {
                conditions.push(lte(shows.date, filters.toDate));
            }

            if (conditions.length > 0) {
                query = query.where(and(...conditions));
            }

            query = query.orderBy(asc(shows.date), asc(shows.time));

            if (filters.limit) {
                query = query.limit(filters.limit);
            }

            return await query;
        } catch (error) {
            logger.error('Error getting shows:', error);
            throw error;
        }
    }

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
                query = query.where(like(comedians.name, `%${escapedSearch}%`));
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

    // Cache operations
    async setCache(key, data, expiresAt, source = 'api', metadata = null) {
        try {
            const compressed = Buffer.from(JSON.stringify(data), 'utf8');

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

            // Decompress data
            const data = JSON.parse(cacheEntry.data.toString('utf8'));

            return {
                ...cacheEntry,
                data,
                metadata: cacheEntry.metadata ? JSON.parse(cacheEntry.metadata) : null
            };
        } catch (error) {
            logger.error('Error getting cache:', error);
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
