const mockLogger = {
    error: jest.fn(),
    warn: jest.fn()
};

jest.mock('../../utils/logger', () => ({
    child: () => mockLogger
}));

const {
    ErrorTypes,
    createError,
    validationError,
    notFoundError,
    authenticationError,
    authorizationError,
    internalError,
    timeoutError,
    withErrorHandling,
    asyncRouteHandler
} = require('../../utils/error-handler');

function responseDouble() {
    return {
        status: jest.fn().mockReturnThis(),
        json: jest.fn().mockReturnThis()
    };
}

describe('error-handler utility', () => {
    beforeEach(() => jest.clearAllMocks());

    test('creates standardized errors with context and logging', () => {
        const cause = new Error('root cause');
        const error = createError(ErrorTypes.DATABASE_ERROR, 'Database failed', cause, { query: 'shows' });

        expect(error).toMatchObject({
            type: ErrorTypes.DATABASE_ERROR,
            code: ErrorTypes.DATABASE_ERROR,
            message: 'Database failed',
            originalError: cause,
            details: { query: 'shows' }
        });
        expect(new Date(error.timestamp).toString()).not.toBe('Invalid Date');
        expect(mockLogger.error).toHaveBeenCalledWith('[DatabaseError] Database failed', {
            originalError: 'root cause',
            details: { query: 'shows' }
        });
    });

    test.each([
        [() => validationError('Bad input', { field: 'date' }), ErrorTypes.VALIDATION_ERROR, 'Bad input'],
        [() => notFoundError('Show'), ErrorTypes.NOT_FOUND, 'Show not found'],
        [() => authenticationError('Sign in'), ErrorTypes.AUTH_ERROR, 'Sign in'],
        [() => authorizationError('Forbidden'), ErrorTypes.AUTHORIZATION_ERROR, 'Forbidden'],
        [() => internalError('Broken'), ErrorTypes.INTERNAL_ERROR, 'Broken'],
        [() => timeoutError('Scrape', 5000), ErrorTypes.TIMEOUT_ERROR, 'Scrape timed out after 5000ms']
    ])('builds the specialized error type %#', (factory, type, message) => {
        expect(factory()).toMatchObject({ type, code: type, message });
    });

    test('passes through successful async work', async () => {
        await expect(withErrorHandling(async () => 'ok', { operation: 'test' })).resolves.toBe('ok');
    });

    test('rethrows standardized failures unchanged', async () => {
        const error = validationError('Invalid');
        await expect(withErrorHandling(async () => { throw error; }, { operation: 'validate' }))
            .rejects.toBe(error);
        expect(mockLogger.warn).toHaveBeenCalledWith(
            "[ValidationError] Operation 'validate' failed: Invalid",
            expect.objectContaining({ context: { operation: 'validate' } })
        );
    });

    test('wraps unexpected failures as internal errors', async () => {
        const cause = new Error('socket closed');
        await expect(withErrorHandling(async () => { throw cause; }, { operation: 'fetch' }))
            .rejects.toMatchObject({
                type: ErrorTypes.INTERNAL_ERROR,
                message: "Operation 'fetch' failed: socket closed",
                originalError: cause
            });
    });

    test('uses unknown as the default operation name', async () => {
        await expect(withErrorHandling(async () => { throw new Error('failure'); }))
            .rejects.toMatchObject({ message: "Operation 'unknown' failed: failure" });
    });

    test('asyncRouteHandler returns successful handler results', async () => {
        const next = jest.fn();
        const handler = asyncRouteHandler(async () => 'result');
        await expect(handler({}, {}, next)).resolves.toBe('result');
        expect(next).not.toHaveBeenCalled();
    });

    test.each([
        [ErrorTypes.VALIDATION_ERROR, 400, true],
        [ErrorTypes.NOT_FOUND, 404, false],
        [ErrorTypes.AUTH_ERROR, 401, false],
        [ErrorTypes.AUTHORIZATION_ERROR, 403, false],
        [ErrorTypes.TIMEOUT_ERROR, 504, false]
    ])('maps %s route errors to HTTP %i', async (type, status, includesDetails) => {
        const res = responseDouble();
        const error = createError(type, 'Request failed', null, { field: 'value' });
        const handler = asyncRouteHandler(async () => { throw error; });

        await handler({ path: '/test', method: 'GET' }, res, jest.fn());

        expect(res.status).toHaveBeenCalledWith(status);
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
            success: false,
            error: type,
            message: 'Request failed',
            ...(includesDetails ? { details: { field: 'value' } } : {})
        }));
    });

    test('maps unexpected route errors to a stable HTTP 500 response', async () => {
        const res = responseDouble();
        const handler = asyncRouteHandler(async () => { throw new Error('private diagnostic'); });

        await handler({ path: '/test', method: 'POST' }, res, jest.fn());

        expect(res.status).toHaveBeenCalledWith(500);
        expect(res.json).toHaveBeenCalledWith({
            success: false,
            error: undefined,
            message: 'An unexpected error occurred',
            details: 'private diagnostic'
        });
        expect(mockLogger.error).toHaveBeenCalledWith('Route handler error:', expect.objectContaining({
            route: '/test',
            method: 'POST',
            error: 'private diagnostic'
        }));
    });
});
