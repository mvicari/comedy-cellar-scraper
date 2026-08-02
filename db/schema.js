const { sql } = require('drizzle-orm');
const { sqliteTable, text, integer, real, blob, index, uniqueIndex } = require('drizzle-orm/sqlite-core');

// Shows table - stores comedy show information
const shows = sqliteTable('shows', {
    id: text('id').primaryKey(),
    date: text('date').notNull(),
    displayDate: text('display_date'),
    time: text('time').notNull(),
    venue: text('venue').notNull(),
    location: text('location').notNull(),
    city: text('city').notNull(),
    cityCode: text('city_code').notNull(),
    showTitle: text('show_title'),
    title: text('title'),
    showDescription: text('show_description'),
    note: text('note'),
    isSpecialShow: integer('is_special_show', { mode: 'boolean' }).default(false),
    soldout: integer('soldout', { mode: 'boolean' }).default(false),
    almostSoldOut: integer('almost_sold_out', { mode: 'boolean' }).default(false),
    mint: integer('mint', { mode: 'boolean' }).default(false),
    cover: real('cover'),
    coverPrice: text('cover_price'),
    available: integer('available'),
    max: integer('max'),
    reservationUrl: text('reservation_url'),
    forwardUrl: text('forward_url'),
    website: text('website'),
    externalUrl: text('external_url'),
    url: text('url'),
    roomId: integer('room_id'),
    timestamp: integer('timestamp'),
    dataSource: text('data_source').default('web_scraping'),
    lastUpdated: text('last_updated').default(sql`(datetime('now'))`),
    createdAt: text('created_at').default(sql`(datetime('now'))`),
    updatedAt: text('updated_at').default(sql`(datetime('now'))`)
}, (table) => ({
    // Single column indexes
    dateIdx: index('idx_shows_date').on(table.date),
    locationIdx: index('idx_shows_location').on(table.location),
    cityCodeIdx: index('idx_shows_city_code').on(table.cityCode),
    venueIdx: index('idx_shows_venue').on(table.venue),

    // Compound indexes for common query patterns
    dateLocationIdx: index('idx_shows_date_location').on(table.date, table.location),
    cityCodeDateIdx: index('idx_shows_city_code_date').on(table.cityCode, table.date),
    dateVenueIdx: index('idx_shows_date_venue').on(table.date, table.venue)

    // Partial index for future shows only (most common query pattern)
    // Note: Partial indexes are created via raw SQL migration, not Drizzle schema
    // This is documented here for reference when creating migrations
}));

// Comedians table - stores comedian information
const comedians = sqliteTable('comedians', {
    id: integer('id').primaryKey({ autoIncrement: true }),
    name: text('name').notNull().unique(),
    bio: text('bio'),
    website: text('website'),
    socialMedia: text('social_media'), // JSON string
    imageUrl: text('image_url'),
    popularity: integer('popularity').default(0),
    totalShows: integer('total_shows').default(0),
    lastSeen: text('last_seen'),
    createdAt: text('created_at').default(sql`(datetime('now'))`),
    updatedAt: text('updated_at').default(sql`(datetime('now'))`)
}, (table) => ({
    nameIdx: index('idx_comedians_name').on(table.name),
    popularityIdx: index('idx_comedians_popularity').on(table.popularity)
}));

// Show-Comedian relationship table (many-to-many)
const showComedians = sqliteTable('show_comedians', {
    id: integer('id').primaryKey({ autoIncrement: true }),
    showId: text('show_id').notNull().references(() => shows.id, { onDelete: 'cascade' }),
    comedianId: integer('comedian_id').notNull().references(() => comedians.id, { onDelete: 'cascade' }),
    order: integer('order').default(0), // Order in the lineup
    isHeadliner: integer('is_headliner', { mode: 'boolean' }).default(false),
    createdAt: text('created_at').default(sql`(datetime('now'))`)
}, (table) => ({
    showIdIdx: index('idx_show_comedians_show_id').on(table.showId),
    comedianIdIdx: index('idx_show_comedians_comedian_id').on(table.comedianId),
    showComedianUniqueIdx: uniqueIndex('idx_show_comedians_show_comedian_unique')
        .on(table.showId, table.comedianId)
}));

// Venues table - stores venue information
const venues = sqliteTable('venues', {
    id: integer('id').primaryKey({ autoIncrement: true }),
    key: text('key').notNull().unique(), // e.g., 'macdougal', 'fatblackpussycat'
    name: text('name').notNull(), // e.g., 'Comedy Cellar (MacDougal St)'
    address: text('address'),
    city: text('city').notNull(),
    state: text('state'),
    country: text('country').default('US'),
    phone: text('phone'),
    website: text('website'),
    capacity: integer('capacity'),
    description: text('description'),
    amenities: text('amenities'), // JSON string
    isActive: integer('is_active', { mode: 'boolean' }).default(true),
    createdAt: text('created_at').default(sql`(datetime('now'))`),
    updatedAt: text('updated_at').default(sql`(datetime('now'))`)
});

// Analytics table - stores user interaction data
const analytics = sqliteTable('analytics', {
    id: integer('id').primaryKey({ autoIncrement: true }),
    sessionId: text('session_id').notNull(),
    event: text('event').notNull(), // e.g., 'show_view', 'search', 'filter_change'
    data: text('data'), // JSON string for additional event data
    userAgent: text('user_agent'),
    ipAddress: text('ip_address'),
    timestamp: integer('timestamp').notNull(),
    createdAt: text('created_at').default(sql`(datetime('now'))`)
}, (table) => ({
    sessionIdTimestampIdx: index('idx_analytics_session_timestamp').on(table.sessionId, table.timestamp)
}));

// Cache table - stores cached API responses and metadata
const cache = sqliteTable('cache', {
    id: integer('id').primaryKey({ autoIncrement: true }),
    key: text('key').notNull().unique(), // e.g., 'lineup_2024-01-15', 'locations'
    data: blob('data').notNull(), // Compressed JSON data
    expiresAt: integer('expires_at').notNull(), // Unix timestamp
    source: text('source').notNull(), // e.g., 'api', 'scraper'
    metadata: text('metadata'), // JSON string for additional cache metadata
    createdAt: text('created_at').default(sql`(datetime('now'))`),
    updatedAt: text('updated_at').default(sql`(datetime('now'))`)
}, (table) => ({
    expiresAtIdx: index('idx_cache_expires_at').on(table.expiresAt)
}));

// System settings table - stores application configuration
const settings = sqliteTable('settings', {
    id: integer('id').primaryKey({ autoIncrement: true }),
    key: text('key').notNull().unique(),
    value: text('value').notNull(),
    type: text('type').notNull(), // 'string', 'number', 'boolean', 'json'
    description: text('description'),
    isPublic: integer('is_public', { mode: 'boolean' }).default(false), // Whether setting can be read by frontend
    createdAt: text('created_at').default(sql`(datetime('now'))`),
    updatedAt: text('updated_at').default(sql`(datetime('now'))`)
});

// Persistent server-side admin sessions. Browser cookies contain only a signed opaque session ID.
const adminSessions = sqliteTable('admin_sessions', {
    sid: text('sid').primaryKey(),
    sessionJson: text('session_json').notNull(),
    expiresAt: integer('expires_at').notNull(),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull()
}, (table) => ({
    expiresAtIdx: index('idx_admin_sessions_expires_at').on(table.expiresAt)
}));

// Export all tables for CommonJS
module.exports = {
    shows,
    comedians,
    showComedians,
    venues,
    analytics,
    cache,
    settings,
    adminSessions
};
