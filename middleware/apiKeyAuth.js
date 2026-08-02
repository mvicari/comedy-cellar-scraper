const crypto = require('crypto');

function apiKeysMatch(providedKey, expectedKey) {
    if (typeof providedKey !== 'string' || typeof expectedKey !== 'string' || !providedKey || !expectedKey) {
        return false;
    }

    const providedDigest = crypto.createHash('sha256').update(providedKey, 'utf8').digest();
    const expectedDigest = crypto.createHash('sha256').update(expectedKey, 'utf8').digest();

    return crypto.timingSafeEqual(providedDigest, expectedDigest);
}

function createApiKeyAuth({ getExpectedKey, logger, scope, notConfiguredMessage, invalidMessage }) {
    return (req, res, next) => {
        const expectedKey = getExpectedKey();

        if (!expectedKey) {
            logger.error(`${scope} API key not configured - denying access`);
            return res.status(500).json({
                error: 'Server configuration error',
                message: notConfiguredMessage
            });
        }

        if (!apiKeysMatch(req.get('X-Admin-API-Key'), expectedKey)) {
            logger.warn(`Unauthorized ${scope.toLowerCase()} access attempt`);
            return res.status(401).json({
                error: 'Unauthorized',
                message: invalidMessage
            });
        }

        logger.debug(`${scope} request authorized`);
        return next();
    };
}

module.exports = { apiKeysMatch, createApiKeyAuth };
