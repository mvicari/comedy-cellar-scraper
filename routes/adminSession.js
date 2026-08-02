const express = require('express');
const { apiKeysMatch } = require('../middleware/apiKeyAuth');
const {
    createOriginValidator,
    establishAdminSession,
    requireCsrf
} = require('../middleware/adminSession');

function createAdminSessionRouter({ config, getAdminKey, logger }) {
    const router = express.Router();
    const validateOrigin = createOriginValidator(config.allowedOrigins);

    router.use((req, res, next) => {
        res.setHeader('Cache-Control', 'no-store');
        next();
    });

    router.post('/login', validateOrigin, (req, res, next) => {
        const adminKey = getAdminKey();
        if (!config.secrets.length || !adminKey) {
            logger.error('Admin session login attempted before session authentication was configured');
            return res.status(500).json({
                error: 'Server configuration error',
                message: 'Admin session access is not configured'
            });
        }

        if (!apiKeysMatch(req.body?.apiKey, adminKey)) {
            logger.warn('Invalid admin login attempt');
            return res.status(401).json({ error: 'Invalid credentials' });
        }

        return establishAdminSession(req, res, next);
    });

    router.get('/session', (req, res) => {
        if (req.session?.adminAuthenticated !== true) {
            return res.status(401).json({ authenticated: false });
        }
        return res.json({ authenticated: true, csrfToken: req.session.csrfToken });
    });

    router.post('/logout', validateOrigin, (req, res, next) => {
        if (req.session?.adminAuthenticated !== true) {
            return res.status(401).json({ error: 'Authentication required' });
        }

        req.adminAuthMethod = 'session';
        return requireCsrf(req, res, () => {
            req.session.destroy(error => {
                if (error) return next(error);
                res.clearCookie(config.cookieName, {
                    httpOnly: true,
                    secure: true,
                    sameSite: 'strict',
                    path: '/'
                });
                return res.status(204).end();
            });
        });
    });

    return router;
}

module.exports = { createAdminSessionRouter };
