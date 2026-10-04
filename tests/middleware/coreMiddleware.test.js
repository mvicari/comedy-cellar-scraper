const { EventEmitter } = require('events');

jest.mock('../../utils/logger', () => ({
    defaultMeta: { service: 'test' },
    runWithCorrelationId: jest.fn((callback) => callback()),
    debug: jest.fn(),
    child: () => ({ warn: jest.fn() })
}));

const logger = require('../../utils/logger');
const requestIdMiddleware = require('../../middleware/requestId');
const timeoutMiddleware = require('../../middleware/timeout');
const {
    successResponse,
    errorResponse,
    sendSuccess,
    sendError,
    sendValidationError,
    sendNotFound,
    asyncHandler
} = require('../../middleware/responseHandler');

function createResponse() {
    const res = new EventEmitter();
    res.statusCode = 200;
    res.headersSent = false;
    res.setHeader = jest.fn();
    res.status = jest.fn((status) => {
        res.statusCode = status;
        return res;
    });
    res.json = jest.fn((body) => body);
    return res;
}

describe('core middleware', () => {
    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    test('request ID middleware preserves a caller ID and logs completion context', () => {
        jest.useFakeTimers();
        jest.setSystemTime(new Date('2026-08-02T12:00:00Z'));
        const req = {
            headers: { 'x-request-id': 'request-from-client' },
            method: 'GET',
            url: '/health',
            ip: '127.0.0.1',
            get: jest.fn(() => 'test-agent')
        };
        const res = createResponse();
        const next = jest.fn();

        requestIdMiddleware()(req, res, next);

        expect(req.id).toBe('request-from-client');
        expect(res.setHeader).toHaveBeenCalledWith('X-Request-ID', 'request-from-client');
        expect(logger.runWithCorrelationId).toHaveBeenCalledWith(expect.any(Function), 'request-from-client');
        expect(next).toHaveBeenCalledTimes(1);

        jest.advanceTimersByTime(25);
        res.statusCode = 204;
        res.emit('finish');
        expect(logger.debug).toHaveBeenLastCalledWith('Request completed', expect.objectContaining({
            requestId: 'request-from-client',
            statusCode: 204,
            duration: '25ms'
        }));
    });

    test('request ID middleware generates an ID when no header is supplied', () => {
        const req = {
            headers: {},
            method: 'POST',
            url: '/api/refresh',
            ip: '127.0.0.1',
            get: jest.fn()
        };
        const res = createResponse();

        requestIdMiddleware()(req, res, jest.fn());

        expect(req.id).toEqual(expect.stringMatching(/^[0-9a-f-]{36}$/));
        expect(res.setHeader).toHaveBeenCalledWith('X-Request-ID', req.id);
    });

    test('request ID middleware replaces malformed or oversized caller IDs', () => {
        for (const bad of ['has spaces', 'a'.repeat(65), 'x\ty']) {
            const req = { headers: { 'x-request-id': bad }, method: 'GET', url: '/', ip: '::1', get: jest.fn() };
            requestIdMiddleware()(req, createResponse(), jest.fn());
            expect(req.id).toEqual(expect.stringMatching(/^[0-9a-f-]{36}$/));
        }
    });

    test('timeout middleware can skip long-running requests', () => {
        jest.useFakeTimers();
        const res = createResponse();
        const next = jest.fn();
        timeoutMiddleware(50, { skip: (req) => req.path === '/api/refresh' })(
            { method: 'POST', url: '/api/refresh', path: '/api/refresh' }, res, next
        );
        expect(next).toHaveBeenCalledTimes(1);
        jest.advanceTimersByTime(1000);
        expect(res.status).not.toHaveBeenCalled();
    });

    test('timeout middleware returns 504 only while a response is still open', () => {
        jest.useFakeTimers();
        const req = { method: 'GET', url: '/slow' };
        const res = createResponse();
        const next = jest.fn();

        timeoutMiddleware(50)(req, res, next);
        expect(next).toHaveBeenCalledTimes(1);
        jest.advanceTimersByTime(50);
        expect(res.status).toHaveBeenCalledWith(504);
        expect(res.json).toHaveBeenCalledWith({
            success: false,
            error: 'RequestTimeout',
            message: 'Request took too long to complete',
            status: 504
        });

        res.status.mockClear();
        res.headersSent = true;
        timeoutMiddleware(50)(req, res, jest.fn());
        jest.advanceTimersByTime(50);
        expect(res.status).not.toHaveBeenCalled();
    });

    test.each(['finish', 'close'])('timeout middleware cancels its timer on %s', (event) => {
        jest.useFakeTimers();
        const res = createResponse();
        timeoutMiddleware(50)({ method: 'GET', url: '/quick' }, res, jest.fn());
        res.emit(event);
        jest.advanceTimersByTime(100);
        expect(res.status).not.toHaveBeenCalled();
    });

    test('response helpers produce and send the documented response shapes', () => {
        expect(successResponse({ id: 1 })).toEqual({ success: true, data: { id: 1 }, message: 'Success' });
        expect(errorResponse('Failure', 'bad')).toEqual({
            success: false,
            error: 'Failure',
            message: 'bad',
            status: 500
        });
        expect(errorResponse('Failure', 'bad', { field: 'name' }, 422)).toEqual({
            success: false,
            error: 'Failure',
            message: 'bad',
            details: { field: 'name' },
            status: 422
        });

        const res = createResponse();
        sendSuccess(res, [1], 'Loaded');
        expect(res.status).toHaveBeenLastCalledWith(200);
        expect(res.json).toHaveBeenLastCalledWith(successResponse([1], 'Loaded'));

        sendError(res, 'Conflict', 'duplicate', { id: 1 }, 409);
        expect(res.status).toHaveBeenLastCalledWith(409);
        sendValidationError(res, 'invalid', [{ field: 'date' }]);
        expect(res.status).toHaveBeenLastCalledWith(400);
        sendNotFound(res, 'Show');
        expect(res.status).toHaveBeenLastCalledWith(404);
        expect(res.json).toHaveBeenLastCalledWith(expect.objectContaining({ message: 'Show not found' }));
    });

    test('asyncHandler returns successful values and converts exceptions to stable 500 responses', async () => {
        const res = createResponse();
        const next = jest.fn();
        await expect(asyncHandler(async () => 'done')({}, res, next)).resolves.toBe('done');

        jest.spyOn(console, 'error').mockImplementation(() => {});
        await asyncHandler(async () => {
            throw new Error('sensitive internal detail');
        })({}, res, next);

        expect(res.status).toHaveBeenCalledWith(500);
        expect(res.json).toHaveBeenLastCalledWith({
            success: false,
            error: 'InternalError',
            message: 'An unexpected error occurred',
            status: 500
        });
    });
});
