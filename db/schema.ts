import { sql } from 'drizzle-orm'
import { sqliteTable, text, integer, real, blob } from 'drizzle-orm/sqlite-core'

// Shows table - stores comedy show information
export const shows = sqliteTable('shows', {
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
  updatedAt: text('updated_at').default(sql`(datetime('now'))`),
})

// Comedians table - stores comedian information
export const comedians = sqliteTable('comedians', {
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
  updatedAt: text('updated_at').default(sql`(datetime('now'))`),
})

// Show-Comedian relationship table (many-to-many)
export const showComedians = sqliteTable('show_comedians', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  showId: text('show_id').notNull().references(() => shows.id, { onDelete: 'cascade' }),
  comedianId: integer('comedian_id').notNull().references(() => comedians.id, { onDelete: 'cascade' }),
  order: integer('order').default(0), // Order in the lineup
  isHeadliner: integer('is_headliner', { mode: 'boolean' }).default(false),
  createdAt: text('created_at').default(sql`(datetime('now'))`),
})

// Venues table - stores venue information
export const venues = sqliteTable('venues', {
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
  updatedAt: text('updated_at').default(sql`(datetime('now'))`),
})

// Analytics table - stores user interaction data
export const analytics = sqliteTable('analytics', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  sessionId: text('session_id').notNull(),
  event: text('event').notNull(), // e.g., 'show_view', 'search', 'filter_change'
  data: text('data'), // JSON string for additional event data
  userAgent: text('user_agent'),
  ipAddress: text('ip_address'),
  timestamp: integer('timestamp').notNull(),
  createdAt: text('created_at').default(sql`(datetime('now'))`),
})

// Cache table - stores cached API responses and metadata
export const cache = sqliteTable('cache', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  key: text('key').notNull().unique(), // e.g., 'lineup_2024-01-15', 'locations'
  data: blob('data').notNull(), // Compressed JSON data
  expiresAt: integer('expires_at').notNull(), // Unix timestamp
  source: text('source').notNull(), // e.g., 'api', 'scraper'
  metadata: text('metadata'), // JSON string for additional cache metadata
  createdAt: text('created_at').default(sql`(datetime('now'))`),
  updatedAt: text('updated_at').default(sql`(datetime('now'))`),
})

// System settings table - stores application configuration
export const settings = sqliteTable('settings', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  key: text('key').notNull().unique(),
  value: text('value').notNull(),
  type: text('type').notNull(), // 'string', 'number', 'boolean', 'json'
  description: text('description'),
  isPublic: integer('is_public', { mode: 'boolean' }).default(false), // Whether setting can be read by frontend
  createdAt: text('created_at').default(sql`(datetime('now'))`),
  updatedAt: text('updated_at').default(sql`(datetime('now'))`),
})

// Export types for use in application code
export type Show = typeof shows.$inferSelect
export type NewShow = typeof shows.$inferInsert
export type Comedian = typeof comedians.$inferSelect
export type NewComedian = typeof comedians.$inferInsert
export type ShowComedian = typeof showComedians.$inferSelect
export type NewShowComedian = typeof showComedians.$inferInsert
export type Venue = typeof venues.$inferSelect
export type NewVenue = typeof venues.$inferInsert
export type Analytics = typeof analytics.$inferSelect
export type NewAnalytics = typeof analytics.$inferInsert
export type Cache = typeof cache.$inferSelect
export type NewCache = typeof cache.$inferInsert
export type Setting = typeof settings.$inferSelect
export type NewSetting = typeof settings.$inferInsert
