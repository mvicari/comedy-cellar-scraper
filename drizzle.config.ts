import type { Config } from 'drizzle-kit'

export default {
  schema: './db/schema.js',
  out: './db/migrations',
  dialect: 'sqlite',
  dbCredentials: {
    url: process.env.DATABASE_URL || './data/comedy-cellar.db',
  },
  verbose: true,
  strict: true,
} satisfies Config
