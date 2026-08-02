const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { getTableConfig } = require('drizzle-orm/sqlite-core');
const { showComedians } = require('../../db/schema');

describe('show_comedians uniqueness', () => {
    test('is represented in the Drizzle schema', () => {
        const tableConfig = getTableConfig(showComedians);
        const uniqueIndex = tableConfig.indexes.find(
            (candidate) => candidate.config.name === 'idx_show_comedians_show_comedian_unique'
        );

        expect(uniqueIndex.config.unique).toBe(true);
        expect(uniqueIndex.config.columns.map((column) => column.name)).toEqual(['show_id', 'comedian_id']);
    });

    test('migration deduplicates existing rows and rejects future duplicates', () => {
        const sqlite = new Database(':memory:');
        sqlite.exec(`
            CREATE TABLE analytics (
                id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
                session_id TEXT NOT NULL,
                timestamp INTEGER NOT NULL
            );
            CREATE TABLE cache (
                id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
                expires_at INTEGER NOT NULL
            );
            CREATE TABLE comedians (
                id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
                name TEXT NOT NULL,
                popularity INTEGER DEFAULT 0
            );
            CREATE TABLE shows (
                id TEXT PRIMARY KEY NOT NULL,
                date TEXT NOT NULL,
                location TEXT NOT NULL,
                city_code TEXT NOT NULL,
                venue TEXT NOT NULL
            );
            CREATE TABLE show_comedians (
                id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,
                show_id TEXT NOT NULL,
                comedian_id INTEGER NOT NULL
            );
            INSERT INTO show_comedians (show_id, comedian_id) VALUES ('show-1', 1), ('show-1', 1);
        `);

        const migrationPath = path.join(__dirname, '../../db/migrations/0004_unique_show_comedians.sql');
        const migrationSql = fs.readFileSync(migrationPath, 'utf8').replace(/--> statement-breakpoint/g, '');
        sqlite.exec(migrationSql);

        expect(sqlite.prepare('SELECT * FROM show_comedians').all()).toHaveLength(1);
        expect(() => {
            sqlite.prepare('INSERT INTO show_comedians (show_id, comedian_id) VALUES (?, ?)').run('show-1', 1);
        }).toThrow(/UNIQUE constraint failed/);
        sqlite.close();
    });
});
