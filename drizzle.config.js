const { defineConfig } = require('drizzle-kit');

module.exports = defineConfig({
    schema: './db/schema.js',
    out: './db/migrations',
    dialect: 'sqlite',
    dbCredentials: {
        url: process.env.DATABASE_URL || './data/comedy-cellar.db'
    }
});
