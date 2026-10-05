/**
 * Gateway tests: every request to comedycellar.com is paced here, and a block makes
 * the whole process go quiet instead of retrying.
 */
jest.mock('fs');
jest.mock('../../utils/logger', () => ({
    child: () => ({ info: jest.fn(), error: jest.fn(), debug: jest.fn(), warn: jest.fn() })
}));
jest.mock('../../config/default', () => ({ scraping: { minGapMs: 1000 } }));

const START = Date.parse('2026-10-04T12:00:00.000Z');
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

const respond = (status, data = {}, headers = {}) => jest.fn(async () => ({ status, data, headers }));

describe('cellarHttp', () => {
    let fs;
    let cellarHttp;

    // Fresh module state per test; `fileContents` is what the cooldown file holds at boot.
    const loadGateway = (fileContents) => {
        jest.resetModules();
        fs = require('fs');
        fs.readFileSync.mockImplementation(() => {
            if (fileContents === undefined) throw Object.assign(new Error('missing'), { code: 'ENOENT' });
            return fileContents;
        });
        cellarHttp = require('../../lib/cellarHttp');
    };

    const untilMs = () => Date.parse(cellarHttp.getCooldown().until);
    const block = (headers) => expect(cellarHttp.request(respond(429, '', headers)))
        .rejects.toMatchObject({ isCellarBlocked: true });

    beforeEach(() => {
        jest.useFakeTimers();
        jest.setSystemTime(START);
        jest.spyOn(Math, 'random').mockReturnValue(0);
        loadGateway();
    });

    afterEach(() => {
        jest.useRealTimers();
        jest.restoreAllMocks();
    });

    describe('pacing', () => {
        test('spaces concurrent callers by the minimum gap', async () => {
            const sent = [];
            const calls = [0, 1, 2].map(i => cellarHttp.request(async () => {
                sent.push(i);
                return { status: 200, data: {} };
            }));

            await jest.advanceTimersByTimeAsync(0);
            expect(sent).toEqual([0]);
            await jest.advanceTimersByTimeAsync(999);
            expect(sent).toEqual([0]);
            await jest.advanceTimersByTimeAsync(1);
            expect(sent).toEqual([0, 1]);
            await jest.advanceTimersByTimeAsync(1000);
            await Promise.all(calls);
            expect(sent).toEqual([0, 1, 2]);
        });

        test('a request queued behind a block is never sent', async () => {
            const queued = respond(200);
            const first = cellarHttp.request(respond(429, ''));
            const second = cellarHttp.request(queued);
            first.catch(() => null);
            second.catch(() => null);

            await jest.advanceTimersByTimeAsync(1000);

            await expect(first).rejects.toMatchObject({ isCellarBlocked: true });
            await expect(second).rejects.toMatchObject({ isCellarBlocked: true });
            expect(queued).not.toHaveBeenCalled();
        });
    });

    describe('classification', () => {
        test.each([429, 403])('a %i response opens a cooldown', async (status) => {
            await expect(cellarHttp.request(respond(status, ''))).rejects.toMatchObject({ isCellarBlocked: true });
            expect(cellarHttp.getCooldown()).toMatchObject({ active: true, level: 1, reason: `HTTP ${status}` });
        });

        test('an axios error carrying a 429 opens a cooldown', async () => {
            const send = jest.fn(async () => {
                throw Object.assign(new Error('Request failed'), { response: { status: 429, headers: {} } });
            });

            await expect(cellarHttp.request(send)).rejects.toMatchObject({ isCellarBlocked: true });
            expect(cellarHttp.getCooldown().active).toBe(true);
        });

        test('an HTML document where JSON was expected opens a cooldown', async () => {
            const send = respond(200, '<!DOCTYPE html><html><title>Just a moment...</title></html>');

            await expect(cellarHttp.request(send, { expect: 'json' })).rejects.toMatchObject({ isCellarBlocked: true });
        });

        test('an HTML document is fine when the caller did not expect JSON', async () => {
            const send = respond(200, '<!DOCTYPE html><html></html>');

            await expect(cellarHttp.request(send)).resolves.toMatchObject({ status: 200 });
            expect(cellarHttp.getCooldown().active).toBe(false);
        });

        test('parsed JSON served with a text/html content type is not a block', async () => {
            const send = respond(200, { show: { html: '<div></div>' } }, { 'content-type': 'text/html; charset=UTF-8' });

            await expect(cellarHttp.request(send, { expect: 'json' })).resolves.toMatchObject({ status: 200 });
            expect(cellarHttp.getCooldown().active).toBe(false);
        });

        test('a 500 response and a network error pass through without a cooldown', async () => {
            await expect(cellarHttp.request(respond(500))).resolves.toMatchObject({ status: 500 });

            jest.setSystemTime(START + 5000);
            const timeout = new Error('timeout of 10000ms exceeded');
            await expect(cellarHttp.request(jest.fn(async () => { throw timeout; }))).rejects.toBe(timeout);

            expect(cellarHttp.getCooldown()).toMatchObject({ active: false, level: 0 });
        });

        test('during a cooldown nothing is sent', async () => {
            await block();
            const send = respond(200);

            await expect(cellarHttp.request(send)).rejects.toMatchObject({ isCellarBlocked: true });
            expect(send).not.toHaveBeenCalled();
        });

        test('isBlockedError recognises only gateway blocks', async () => {
            const error = await cellarHttp.request(respond(429, '')).catch(e => e);

            expect(cellarHttp.isBlockedError(error)).toBe(true);
            expect(cellarHttp.isBlockedError(new Error('timeout'))).toBe(false);
            expect(cellarHttp.isBlockedError(null)).toBe(false);
        });
    });

    describe('cooldown length', () => {
        test.each([
            ['120', 2 * MINUTE],
            ['0', MINUTE],
            ['5', MINUTE],
            ['999999', 24 * HOUR],
            [new Date(START + 10 * MINUTE).toUTCString(), 10 * MINUTE],
            [new Date(START - HOUR).toUTCString(), MINUTE],
            ['soon', 15 * MINUTE]
        ])('Retry-After %s', async (header, expected) => {
            await block({ 'retry-after': header });

            expect(untilMs() - START).toBe(expected);
        });

        test('consecutive blocks climb 15 min, 1 h, 6 h and stay there', async () => {
            const lengths = [];
            let now = START;
            for (let i = 0; i < 4; i++) {
                jest.setSystemTime(now);
                await block();
                lengths.push(untilMs() - now);
                now = untilMs() + 1000;
            }

            expect(lengths).toEqual([15 * MINUTE, HOUR, 6 * HOUR, 6 * HOUR]);
        });

        test('a success after the cooldown resets the ladder', async () => {
            await block();
            jest.setSystemTime(START + 16 * MINUTE);
            await cellarHttp.request(respond(200), { expect: 'json' });
            expect(cellarHttp.getCooldown()).toMatchObject({ active: false, level: 0 });

            // The success above took a pacing slot; move past it so the next call is not queued
            // behind a timer that fake timers would never fire.
            jest.setSystemTime(START + 17 * MINUTE);
            await block();
            expect(untilMs() - (START + 17 * MINUTE)).toBe(15 * MINUTE);
        });

        test('a 200 without expect does not reset the ladder', async () => {
            await block();
            jest.setSystemTime(START + 16 * MINUTE);
            await cellarHttp.request(respond(200, '<!DOCTYPE html><html>challenge</html>'));
            expect(cellarHttp.getCooldown()).toMatchObject({ active: false, level: 1 });

            jest.setSystemTime(START + 17 * MINUTE);
            await block();
            expect(untilMs() - (START + 17 * MINUTE)).toBe(HOUR);
        });

        test('two in-flight requests that are both blocked move the ladder one rung', async () => {
            let releaseSlow;
            const slow = cellarHttp.request(() => new Promise((resolve) => { releaseSlow = resolve; }));
            const fast = cellarHttp.request(respond(429, ''));
            slow.catch(() => null);
            fast.catch(() => null);

            await jest.advanceTimersByTimeAsync(1000);
            await expect(fast).rejects.toMatchObject({ isCellarBlocked: true });
            const until = cellarHttp.getCooldown().until;

            releaseSlow({ status: 429, data: '', headers: {} });
            await expect(slow).rejects.toMatchObject({ isCellarBlocked: true });

            expect(cellarHttp.getCooldown()).toMatchObject({ level: 1, until });
        });
    });

    describe('persistence', () => {
        test('a block is written via temp file and rename', async () => {
            await block();

            const [tmpPath, contents] = fs.writeFileSync.mock.calls[0];
            expect(tmpPath).toMatch(/cellar-cooldown\.json\.\d+\.tmp$/);
            expect(JSON.parse(contents)).toMatchObject({
                until: new Date(START + 15 * MINUTE).toISOString(),
                level: 1,
                reason: 'HTTP 429'
            });
            expect(fs.renameSync).toHaveBeenCalledWith(tmpPath, expect.stringMatching(/cellar-cooldown\.json$/));
        });

        test('an active cooldown survives a restart', async () => {
            loadGateway(JSON.stringify({
                until: new Date(START + 30 * MINUTE).toISOString(), level: 2, reason: 'HTTP 429'
            }));
            const send = respond(200);

            expect(cellarHttp.getCooldown()).toMatchObject({ active: true, level: 2 });
            await expect(cellarHttp.request(send)).rejects.toMatchObject({ isCellarBlocked: true });
            expect(send).not.toHaveBeenCalled();
        });

        test('a far-future cooldown is clamped to 24 hours on load', async () => {
            loadGateway(JSON.stringify({ until: '2099-01-01T00:00:00.000Z', level: 1, reason: 'HTTP 429' }));

            expect(cellarHttp.getCooldown().active).toBe(true);
            expect(untilMs()).toBe(START + 24 * HOUR);
        });

        test('an expired cooldown keeps its rung until a request succeeds', async () => {
            loadGateway(JSON.stringify({
                until: new Date(START - MINUTE).toISOString(), level: 2, reason: 'HTTP 429'
            }));

            expect(cellarHttp.getCooldown().active).toBe(false);
            await block();
            expect(untilMs() - START).toBe(6 * HOUR);
        });

        test.each(['', '{"until":', 'null', '{"until":"never","level":"x"}', '[]'])(
            'a damaged cooldown file (%j) means no cooldown',
            async (contents) => {
                loadGateway(contents);

                expect(cellarHttp.getCooldown()).toEqual({ active: false, until: null, level: 0, reason: null });
                await expect(cellarHttp.request(respond(200))).resolves.toMatchObject({ status: 200 });
            }
        );

        test('a failed write does not turn a block into a crash', async () => {
            fs.writeFileSync.mockImplementation(() => { throw new Error('ENOSPC'); });

            await block();
            expect(cellarHttp.getCooldown().active).toBe(true);
        });
    });
});
