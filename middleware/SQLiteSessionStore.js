const session = require('express-session');

const CREATE_SESSION_TABLE_SQL = `
    CREATE TABLE IF NOT EXISTS admin_sessions (
        sid TEXT PRIMARY KEY NOT NULL,
        session_json TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_admin_sessions_expires_at
    ON admin_sessions (expires_at);
`;

class SQLiteSessionStore extends session.Store {
    constructor({ database, cleanupIntervalMs = 5 * 60 * 1000, defaultMaxAgeMs = 20 * 60 * 1000 }) {
        super();
        if (!database) throw new TypeError('SQLiteSessionStore requires a better-sqlite3 database');

        this.database = database;
        this.defaultMaxAgeMs = defaultMaxAgeMs;
        // Keep first boot safe even before the asynchronous migration promise settles.
        // The journaled migration remains the schema source of truth.
        SQLiteSessionStore.initializeSchema(database);
        this.getStatement = database.prepare(
            'SELECT session_json, expires_at FROM admin_sessions WHERE sid = ?'
        );
        this.setStatement = database.prepare(`
            INSERT INTO admin_sessions (sid, session_json, expires_at, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(sid) DO UPDATE SET
                session_json = excluded.session_json,
                expires_at = excluded.expires_at,
                updated_at = excluded.updated_at
        `);
        this.destroyStatement = database.prepare('DELETE FROM admin_sessions WHERE sid = ?');
        this.touchStatement = database.prepare(`
            UPDATE admin_sessions
            SET session_json = ?, expires_at = ?, updated_at = ?
            WHERE sid = ?
        `);
        this.cleanupStatement = database.prepare('DELETE FROM admin_sessions WHERE expires_at <= ?');

        this.cleanupTimer = setInterval(() => {
            try {
                this.cleanupExpired();
            } catch (error) {
                this.emit('disconnect', error);
            }
        }, cleanupIntervalMs);
        this.cleanupTimer.unref?.();
    }

    static initializeSchema(database) {
        database.exec(CREATE_SESSION_TABLE_SQL);
    }

    get(sid, callback) {
        try {
            const row = this.getStatement.get(sid);
            if (!row) return callback(null, null);

            if (row.expires_at <= Date.now()) {
                this.destroyStatement.run(sid);
                return callback(null, null);
            }

            return callback(null, JSON.parse(row.session_json));
        } catch (error) {
            return callback(error);
        }
    }

    set(sid, sessionValue, callback = () => {}) {
        try {
            const now = Date.now();
            const expiresAt = this.getExpiry(sessionValue, now);
            this.setStatement.run(sid, JSON.stringify(sessionValue), expiresAt, now, now);
            callback(null);
        } catch (error) {
            callback(error);
        }
    }

    destroy(sid, callback = () => {}) {
        try {
            this.destroyStatement.run(sid);
            callback(null);
        } catch (error) {
            callback(error);
        }
    }

    touch(sid, sessionValue, callback = () => {}) {
        try {
            const now = Date.now();
            const expiresAt = this.getExpiry(sessionValue, now);
            this.touchStatement.run(JSON.stringify(sessionValue), expiresAt, now, sid);
            callback(null);
        } catch (error) {
            callback(error);
        }
    }

    cleanupExpired(now = Date.now()) {
        return this.cleanupStatement.run(now).changes;
    }

    stop() {
        if (this.cleanupTimer) {
            clearInterval(this.cleanupTimer);
            this.cleanupTimer = null;
        }
    }

    getExpiry(sessionValue, now) {
        const expires = sessionValue?.cookie?.expires;
        const expiresAt = expires ? new Date(expires).getTime() : now + this.defaultMaxAgeMs;
        return Number.isFinite(expiresAt) ? expiresAt : now + this.defaultMaxAgeMs;
    }
}

module.exports = { SQLiteSessionStore, CREATE_SESSION_TABLE_SQL };
