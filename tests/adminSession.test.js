const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');
const express = require('express');
const request = require('supertest');
const {
    createAdminSession,
    createAdminAuth,
    requireAdminPageSession,
    requireCsrf
} = require('../middleware/adminSession');
const { createAdminSessionRouter } = require('../routes/adminSession');

const ORIGIN = 'https://ccscraper.example';
const ADMIN_KEY = 'correct-admin-key';
const OLD_SECRET = 'old-session-secret-with-at-least-32-bytes';
const NEW_SECRET = 'new-session-secret-with-at-least-32-bytes';
const logger = {
    error: jest.fn(),
    warn: jest.fn()
};

function cookiePair(response) {
    return response.headers['set-cookie'][0].split(';', 1)[0];
}

describe('persistent admin sessions', () => {
    let directory;
    let filename;
    const resources = [];

    beforeEach(() => {
        directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-admin-session-'));
        filename = path.join(directory, 'sessions.db');
        jest.clearAllMocks();
    });

    afterEach(() => {
        for (const resource of resources.splice(0)) {
            resource.session.store?.stop();
            resource.database.close();
        }
        fs.rmSync(directory, { recursive: true, force: true });
    });

    function build({ secrets = [OLD_SECRET], maxAgeMs = 20 * 60 * 1000 } = {}) {
        const database = new Database(filename);
        database.pragma('journal_mode = WAL');
        const config = {
            cookieName: '__Host-cc_admin',
            secrets,
            maxAgeMs,
            cleanupIntervalMs: 60000,
            allowedOrigins: [ORIGIN]
        };
        const adminSession = createAdminSession({ config, database });
        const authenticate = createAdminAuth({ getExpectedKey: () => ADMIN_KEY, logger });
        const app = express();
        const handler = jest.fn((req, res) => res.json({ ok: true, method: req.adminAuthMethod }));

        app.set('trust proxy', 1);
        app.use(express.json());
        app.use(adminSession.middleware);
        app.use('/admin', createAdminSessionRouter({
            config,
            getAdminKey: () => ADMIN_KEY,
            logger
        }));
        app.get('/admin-page', requireAdminPageSession, (req, res) => res.send('dashboard'));
        app.get('/api/admin/read', authenticate, handler);
        app.post('/api/admin/write', authenticate, requireCsrf, handler);

        const resource = { app, config, database, session: adminSession, handler };
        resources.push(resource);
        return resource;
    }

    function login(app, overrides = {}) {
        return request(app)
            .post('/admin/login')
            .set('Origin', overrides.origin || ORIGIN)
            .set('X-Forwarded-Proto', overrides.proto || 'https')
            .send({ apiKey: overrides.apiKey || ADMIN_KEY });
    }

    test('sets an opaque hardened host-only cookie through the trusted HTTPS proxy', async () => {
        const { app } = build();
        const response = await login(app).expect(200);
        const setCookie = response.headers['set-cookie'][0];

        expect(setCookie).toContain('__Host-cc_admin=');
        expect(setCookie).toContain('Path=/');
        expect(setCookie).toContain('HttpOnly');
        expect(setCookie).toContain('Secure');
        expect(setCookie).toContain('SameSite=Strict');
        expect(setCookie).not.toContain('Domain=');
        expect(setCookie).not.toContain(ADMIN_KEY);
        expect(response.body.csrfToken).toHaveLength(43);
        expect(response.headers['cache-control']).toBe('no-store');
    });

    test('does not issue the secure cookie when the proxy classifies the request as HTTP', async () => {
        const { app } = build();
        const response = await login(app, { proto: 'http' }).expect(200);
        expect(response.headers['set-cookie']).toBeUndefined();
    });

    test('persists authentication across application restarts', async () => {
        const first = build();
        const response = await login(first.app).expect(200);
        const cookie = cookiePair(response);
        first.session.store.stop();
        first.database.close();
        resources.splice(resources.indexOf(first), 1);

        const second = build();
        await request(second.app)
            .get('/api/admin/read')
            .set('X-Forwarded-Proto', 'https')
            .set('Cookie', cookie)
            .expect(200, { ok: true, method: 'session' });
    });

    test('shares sessions between two simultaneous app instances on the same SQLite volume', async () => {
        const first = build();
        const second = build();
        const response = await login(first.app).expect(200);
        const cookie = cookiePair(response);

        await request(second.app)
            .get('/api/admin/read')
            .set('X-Forwarded-Proto', 'https')
            .set('Cookie', cookie)
            .expect(200, { ok: true, method: 'session' });
    });

    test('accepts old cookies during signing-secret rotation', async () => {
        const first = build();
        const response = await login(first.app).expect(200);
        const cookie = cookiePair(response);
        first.session.store.stop();
        first.database.close();
        resources.splice(resources.indexOf(first), 1);

        const rotated = build({ secrets: [NEW_SECRET, OLD_SECRET] });
        const authenticated = await request(rotated.app)
            .get('/api/admin/read')
            .set('X-Forwarded-Proto', 'https')
            .set('Cookie', cookie)
            .expect(200);

        expect(authenticated.headers['set-cookie'][0]).toContain('__Host-cc_admin=');
    });

    test('rejects tampered cookies before the protected handler runs', async () => {
        const { app, handler } = build();
        const response = await login(app).expect(200);
        const cookie = cookiePair(response);
        const tampered = `${cookie.slice(0, -1)}${cookie.endsWith('a') ? 'b' : 'a'}`;

        await request(app)
            .get('/api/admin/read')
            .set('X-Forwarded-Proto', 'https')
            .set('Cookie', tampered)
            .expect(401);

        expect(handler).not.toHaveBeenCalled();
    });

    test('invalidates and removes expired persistent sessions', async () => {
        const { app, database } = build();
        const response = await login(app).expect(200);
        const cookie = cookiePair(response);
        database.prepare('UPDATE admin_sessions SET expires_at = 0').run();

        await request(app)
            .get('/api/admin/read')
            .set('X-Forwarded-Proto', 'https')
            .set('Cookie', cookie)
            .expect(401);

        expect(database.prepare('SELECT COUNT(*) AS count FROM admin_sessions').get().count).toBe(0);
    });

    test('destroys the server-side session and clears the cookie on logout', async () => {
        const { app, database } = build();
        const response = await login(app).expect(200);
        const cookie = cookiePair(response);

        await request(app)
            .post('/admin/logout')
            .set('Origin', ORIGIN)
            .set('X-Forwarded-Proto', 'https')
            .set('Cookie', cookie)
            .set('X-CSRF-Token', response.body.csrfToken)
            .expect(204)
            .expect('Set-Cookie', /__Host-cc_admin=;/);

        expect(database.prepare('SELECT COUNT(*) AS count FROM admin_sessions').get().count).toBe(0);
        await request(app)
            .get('/api/admin/read')
            .set('X-Forwarded-Proto', 'https')
            .set('Cookie', cookie)
            .expect(401);
    });

    test('requires CSRF for session writes while header-authenticated writes bypass it', async () => {
        const { app } = build();
        const response = await login(app).expect(200);
        const cookie = cookiePair(response);

        await request(app)
            .post('/api/admin/write')
            .set('X-Forwarded-Proto', 'https')
            .set('Cookie', cookie)
            .expect(403);
        await request(app)
            .post('/api/admin/write')
            .set('X-Forwarded-Proto', 'https')
            .set('Cookie', cookie)
            .set('X-CSRF-Token', response.body.csrfToken)
            .expect(200, { ok: true, method: 'session' });
        await request(app)
            .post('/api/admin/write')
            .set('X-Admin-API-Key', ADMIN_KEY)
            .expect(200, { ok: true, method: 'api-key' });
    });

    test('rejects missing and cross-origin login requests', async () => {
        const { app, database } = build();

        await request(app)
            .post('/admin/login')
            .set('X-Forwarded-Proto', 'https')
            .send({ apiKey: ADMIN_KEY })
            .expect(403);
        await login(app, { origin: 'https://evil.example' }).expect(403);
        expect(database.prepare('SELECT COUNT(*) AS count FROM admin_sessions').get().count).toBe(0);
    });

    test('regenerates the session on login and never accepts a query-string key', async () => {
        const { app } = build();
        const anonymousCookie = await request(app)
            .get('/admin/session')
            .set('X-Forwarded-Proto', 'https')
            .expect(401);
        expect(anonymousCookie.headers['set-cookie']).toBeUndefined();

        await request(app)
            .get(`/api/admin/read?apiKey=${ADMIN_KEY}`)
            .expect(401);
    });

    test('redirects unauthenticated browser navigation to the login page', async () => {
        const { app } = build();
        await request(app).get('/admin-page').expect(303).expect('Location', '/admin/login');
    });
});
