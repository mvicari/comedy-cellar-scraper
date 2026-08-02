jest.mock('../../utils/logger', () => ({
    child: () => ({
        info: jest.fn(),
        error: jest.fn(),
        debug: jest.fn(),
        warn: jest.fn()
    })
}));

const ValidationService = require('../../services/ValidationService');

function validShow(overrides = {}) {
    return {
        date: '2026-08-02',
        time: '8:00 PM',
        venue: 'Comedy Cellar',
        location: 'MacDougal Street',
        city: 'New York',
        cityCode: 'nyc',
        ...overrides
    };
}

describe('ValidationService', () => {
    let service;

    beforeEach(() => {
        service = new ValidationService();
    });

    test('validates supported schemas, strips unknown values, and describes all failures', () => {
        const valid = service.validate('lineupQuery', { page: '2', limit: '10', ignored: true });
        expect(valid).toEqual({
            isValid: true,
            error: null,
            details: null,
            data: { page: 2, limit: 10 }
        });

        const invalid = service.validate('show', { date: 'bad', venue: '' });
        expect(invalid.isValid).toBe(false);
        expect(invalid.data).toBeNull();
        expect(invalid.details.length).toBeGreaterThan(1);
        expect(invalid.details).toEqual(expect.arrayContaining([
            expect.objectContaining({ field: 'date' }),
            expect.objectContaining({ field: 'time' })
        ]));

        expect(service.validate('missing', {})).toEqual({
            isValid: false,
            error: 'Unknown validation schema: missing',
            data: null
        });
    });

    test('sanitizes show text and comedian objects without changing non-string inputs', () => {
        const result = service.validateShow(validShow({
            showTitle: '<b>Live</b>',
            note: 'Sam & "friends" / guests',
            comedians: [
                '<script>alert(1)</script>',
                { name: 'A/B', bio: "'quoted'" }
            ]
        }));

        expect(result.isValid).toBe(true);
        expect(result.data.showTitle).toBe('&lt;b&gt;Live&lt;&#x2F;b&gt;');
        expect(result.data.note).toBe('Sam & &quot;friends&quot; &#x2F; guests');
        expect(result.data.comedians).toEqual([
            '&lt;script&gt;alert(1)&lt;&#x2F;script&gt;',
            { name: 'A&#x2F;B', bio: '&#x27;quoted&#x27;' }
        ]);
        expect(service.sanitizeHtml(42)).toBe(42);
    });

    test('validates pagination and falls back safely on invalid parameters', () => {
        expect(service.validatePagination({ page: '3', limit: '40', sort: 'date', order: 'desc', extra: true }))
            .toMatchObject({ page: 3, limit: 40, sort: 'date', order: 'desc', extra: true });
        expect(service.validatePagination({ page: 0, limit: 1000 })).toEqual({
            page: 1,
            limit: 20,
            order: 'asc'
        });
    });

    test('accepts bounded date ranges and rejects reversed or overlong ranges', () => {
        expect(service.validateDateRange('2026-01-01', '2026-12-31').error).toBeUndefined();
        expect(service.validateDateRange('2026-02-01', '2026-01-01').error).toBeDefined();
        expect(service.validateDateRange('2025-01-01', '2026-12-31').error).toBeDefined();
        expect(service.validateDateRange('bad', '2026-12-31').error).toBeDefined();
    });

    test('rate limiting counts only requests still inside the current window', () => {
        jest.spyOn(Date, 'now').mockReturnValueOnce(1000).mockReturnValueOnce(1001).mockReturnValueOnce(2000);
        expect(service.checkRateLimit('client', 1, 100)).toBe(true);
        expect(service.checkRateLimit('client', 1, 100)).toBe(false);
        expect(service.checkRateLimit('client', 1, 100)).toBe(true);
    });

    test('request middleware replaces data after validation and rejects invalid requests', () => {
        const validReq = { query: { page: '2', unknown: 'removed' } };
        const validRes = { status: jest.fn(), json: jest.fn() };
        const next = jest.fn();
        service.middleware('lineupQuery', 'query')(validReq, validRes, next);
        expect(validReq.query).toEqual({ page: 2, limit: 50 });
        expect(next).toHaveBeenCalledTimes(1);

        const invalidRes = {
            status: jest.fn().mockReturnThis(),
            json: jest.fn()
        };
        service.middleware('show')({ body: {} }, invalidRes, next);
        expect(invalidRes.status).toHaveBeenCalledWith(400);
        expect(invalidRes.json).toHaveBeenCalledWith(expect.objectContaining({ error: 'Validation failed' }));
    });

    test('response validation permits extra fields and response middleware does not block output', () => {
        const valid = service.validateResponse('show', validShow({ extra: true }));
        expect(valid.isValid).toBe(true);
        expect(valid.data.extra).toBe(true);

        const res = {
            statusCode: 200,
            json: jest.fn((data) => data)
        };
        const next = jest.fn();
        service.responseValidator('show')({ method: 'GET', path: '/show' }, res, next);
        expect(next).toHaveBeenCalledTimes(1);
        expect(res.json({ bad: true })).toEqual({ bad: true });

        res.statusCode = 500;
        expect(res.json({ error: 'server error' })).toEqual({ error: 'server error' });
    });
});
