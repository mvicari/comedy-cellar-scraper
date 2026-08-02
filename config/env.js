function getEnvironmentValue(name) {
    const rawValue = process.env[name];
    if (rawValue === undefined || rawValue.trim() === '') {
        return undefined;
    }

    return rawValue.trim();
}

function parseInteger(name, defaultValue, { min = Number.MIN_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER } = {}) {
    const rawValue = getEnvironmentValue(name);
    if (rawValue === undefined) {
        return defaultValue;
    }

    if (!/^-?\d+$/.test(rawValue)) {
        throw new Error(`Invalid configuration: ${name} must be an integer`);
    }

    const value = Number(rawValue);
    if (!Number.isSafeInteger(value) || value < min || value > max) {
        throw new Error(`Invalid configuration: ${name} must be between ${min} and ${max}`);
    }

    return value;
}

function parseBoolean(name, defaultValue) {
    const rawValue = getEnvironmentValue(name);
    if (rawValue === undefined) {
        return defaultValue;
    }

    if (rawValue === 'true') return true;
    if (rawValue === 'false') return false;

    throw new Error(`Invalid configuration: ${name} must be either true or false`);
}

function normalizeOrigin(origin, environmentName) {
    let parsed;
    try {
        parsed = new URL(origin);
    } catch (error) {
        throw new Error(`Invalid configuration: ${environmentName} contains an invalid origin: ${origin}`);
    }

    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.origin === 'null') {
        throw new Error(`Invalid configuration: ${environmentName} origins must use http or https`);
    }

    if (parsed.username || parsed.password || parsed.search || parsed.hash || parsed.pathname !== '/') {
        throw new Error(`Invalid configuration: ${environmentName} entries must be origins without paths or credentials`);
    }

    return parsed.origin;
}

function parseOrigins(name, defaultValue) {
    const rawValue = getEnvironmentValue(name);
    if (rawValue === undefined) {
        return [...defaultValue];
    }

    const origins = rawValue
        .split(',')
        .map(origin => origin.trim())
        .filter(Boolean)
        .map(origin => normalizeOrigin(origin, name));

    return [...new Set(origins)];
}

function parseSecrets(name, defaultValue = []) {
    const rawValue = getEnvironmentValue(name);
    if (rawValue === undefined) {
        return [...defaultValue];
    }

    const secrets = rawValue
        .split(',')
        .map(secret => secret.trim())
        .filter(Boolean);

    if (secrets.length === 0) {
        throw new Error(`Invalid configuration: ${name} must contain at least one secret`);
    }

    for (const secret of secrets) {
        if (Buffer.byteLength(secret, 'utf8') < 32) {
            throw new Error(`Invalid configuration: every ${name} secret must be at least 32 bytes`);
        }
    }

    return [...new Set(secrets)];
}

module.exports = {
    parseBoolean,
    parseInteger,
    parseOrigins,
    parseSecrets
};
