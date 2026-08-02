const crypto = require('crypto');
const session = require('express-session');
const { apiKeysMatch } = require('./apiKeyAuth');
const { SQLiteSessionStore } = require('./SQLiteSessionStore');

function createAdminSession({ config, database }) {
    if (!config.secrets.length) {
        return {
            configured: false,
            middleware: (req, res, next) => next(),
            store: null
        };
    }

    const store = new SQLiteSessionStore({
        database,
        cleanupIntervalMs: config.cleanupIntervalMs,
        defaultMaxAgeMs: config.maxAgeMs
    });
    const middleware = session({
        name: config.cookieName,
        secret: config.secrets,
        store,
        resave: false,
        saveUninitialized: false,
        rolling: true,
        cookie: {
            httpOnly: true,
            secure: true,
            sameSite: 'strict',
            path: '/',
            maxAge: config.maxAgeMs
        }
    });

    return { configured: true, middleware, store };
}

function createAdminAuth({ getExpectedKey, logger }) {
    return (req, res, next) => {
        const expectedKey = getExpectedKey();
        if (!expectedKey) {
            logger.error('Admin API key not configured - denying access');
            return res.status(500).json({
                error: 'Server configuration error',
                message: 'Admin access not configured: ADMIN_API_KEY is not set'
            });
        }

        const headerKey = req.get('X-Admin-API-Key');
        if (headerKey !== undefined) {
            if (!apiKeysMatch(headerKey, expectedKey)) {
                logger.warn('Unauthorized admin access attempt');
                return res.status(401).json({
                    error: 'Unauthorized',
                    message: 'Invalid X-Admin-API-Key header'
                });
            }

            req.adminAuthMethod = 'api-key';
            return next();
        }

        if (req.session?.adminAuthenticated === true) {
            req.adminAuthMethod = 'session';
            return next();
        }

        logger.warn('Unauthorized admin access attempt');
        return res.status(401).json({
            error: 'Unauthorized',
            message: 'Admin session or X-Admin-API-Key header required'
        });
    };
}

function requireAdminPageSession(req, res, next) {
    if (req.session?.adminAuthenticated === true) return next();
    return res.redirect(303, '/admin/login');
}

function createOriginValidator(allowedOrigins) {
    const allowed = new Set(allowedOrigins);
    return (req, res, next) => {
        const origin = req.get('Origin');
        if (!origin || !allowed.has(origin)) {
            return res.status(403).json({ error: 'Invalid request origin' });
        }
        return next();
    };
}

function requireCsrf(req, res, next) {
    if (req.adminAuthMethod === 'api-key') return next();

    if (req.adminAuthMethod !== 'session' || !apiKeysMatch(req.get('X-CSRF-Token'), req.session?.csrfToken)) {
        return res.status(403).json({ error: 'Invalid CSRF token' });
    }

    return next();
}

function establishAdminSession(req, res, next) {
    req.session.regenerate(error => {
        if (error) return next(error);

        req.session.adminAuthenticated = true;
        req.session.csrfToken = crypto.randomBytes(32).toString('base64url');
        return req.session.save(saveError => {
            if (saveError) return next(saveError);
            return res.json({ authenticated: true, csrfToken: req.session.csrfToken });
        });
    });
}

module.exports = {
    createAdminSession,
    createAdminAuth,
    createOriginValidator,
    establishAdminSession,
    requireAdminPageSession,
    requireCsrf
};
