const webpush = require('web-push');
const PushService = require('../../services/PushService');

describe('PushService', () => {
    const show = (date, time, venue, comedians) => ({
        date,
        displayDate: date,
        time,
        venue,
        location: venue,
        comedians: comedians.map(name => ({ name }))
    });

    // Use a future date so the today-filter never trips as the suite ages
    const future = (() => {
        const d = new Date();
        d.setDate(d.getDate() + 10);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    })();

    const past = '2020-01-01';

    let service;
    beforeEach(() => {
        // No VAPID env in tests: service is disabled but diff logic still works
        service = new PushService();
    });

    describe('computeNewlyListed', () => {
        test('detects a comedian added to an existing show', () => {
            const prev = [show(future, '8:00 pm', 'villageunderground', ['Alice Jones'])];
            const next = [show(future, '8:00 pm', 'villageunderground', ['Alice Jones', 'Dave Attell'])];

            const added = service.computeNewlyListed(prev, next);
            expect(added).toHaveLength(1);
            expect(added[0]).toMatchObject({ name: 'dave attell', date: future });
        });

        test('treats every comedian on a brand-new show as newly listed', () => {
            const next = [show(future, '10:00 pm', 'macdougal', ['Alice Jones', 'Bob Smith'])];
            const added = service.computeNewlyListed([], next);
            expect(added.map(a => a.name).sort()).toEqual(['alice jones', 'bob smith']);
        });

        test('ignores unchanged shows', () => {
            const shows = [show(future, '8:00 pm', 'villageunderground', ['Alice Jones'])];
            expect(service.computeNewlyListed(shows, shows)).toHaveLength(0);
        });

        test('ignores past shows', () => {
            const next = [show(past, '8:00 pm', 'villageunderground', ['Alice Jones'])];
            expect(service.computeNewlyListed([], next)).toHaveLength(0);
        });

        test('matches shows by date+time+venue, not by identity', () => {
            const prev = [show(future, '8:00 pm', 'villageunderground', ['Alice Jones'])];
            // Same logical show, different object, plus a time change -> different key,
            // so its comedians count as newly listed under the new slot
            const next = [show(future, '9:00 pm', 'villageunderground', ['Alice Jones'])];
            const added = service.computeNewlyListed(prev, next);
            expect(added).toHaveLength(1);
            expect(added[0].time).toBe('9:00 pm');
        });

        test('handles string comedians and missing fields', () => {
            const next = [{ date: future, time: '8:00 pm', venue: 'macdougal', comedians: ['Carol Danvers', null, ''] }];
            const added = service.computeNewlyListed([], next);
            expect(added).toHaveLength(1);
            expect(added[0].name).toBe('carol danvers');
        });
    });

    describe('notifyLineupChanges', () => {
        test('no-ops when disabled or baseline is empty', async () => {
            await expect(service.notifyLineupChanges([], [show(future, '8:00 pm', 'macdougal', ['A'])]))
                .resolves.toBeUndefined();
        });
    });

    describe('timezone and duplicate handling', () => {
        const originalTZ = process.env.TZ;
        afterEach(() => {
            jest.useRealTimers();
            jest.restoreAllMocks();
            if (originalTZ === undefined) delete process.env.TZ;
            else process.env.TZ = originalTZ;
        });

        test("uses the New York date, so tonight's shows still notify after 8pm ET on a UTC server", () => {
            process.env.TZ = 'UTC';
            jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout', 'setImmediate', 'nextTick', 'queueMicrotask'] });
            jest.setSystemTime(new Date('2026-08-04T01:30:00Z')); // 2026-08-03 21:30 ET
            expect(PushService.nyToday()).toBe('2026-08-03');

            const next = [show('2026-08-03', '11:00 pm', 'macdougal', ['Dave Attell'])];
            expect(service.computeNewlyListed([], next)).toHaveLength(1);
        });

        test('same-time shows sharing a key (FBPC Bar + Lounge) are not re-announced', () => {
            const shows = [
                show(future, '9:00 pm', 'fatblackpussycat', ['Bar Act']),
                show(future, '9:00 pm', 'fatblackpussycat', ['Lounge Act'])
            ];
            expect(service.computeNewlyListed(shows, shows)).toHaveLength(0);
        });

        test('sends one alert per comedian+date and serializes overlapping passes', async () => {
            service.enabled = true;
            service.saveToFile = jest.fn().mockResolvedValue();
            service.subscriptions.set('ep1', { subscription: { endpoint: 'ep1' }, favorites: ['dave attell'] });
            const send = jest.spyOn(webpush, 'sendNotification').mockResolvedValue({});

            const prev = [show(future, '1:00 pm', 'macdougal', ['Someone'])];
            const next = [
                show(future, '7:00 pm', 'macdougal', ['Dave Attell']),
                show(future, '9:30 pm', 'villageunderground', ['Dave Attell'])
            ];

            // Two refreshes finishing back-to-back must not both alert before `notified` is updated
            await Promise.all([
                service.notifyLineupChanges(prev, next),
                service.notifyLineupChanges(prev, next)
            ]);

            expect(send).toHaveBeenCalledTimes(1);
            const payload = JSON.parse(send.mock.calls[0][1]);
            expect(payload.title).toBe('Dave Attell was added to a lineup');
        });
    });

    describe('subscribe', () => {
        test('normalizes favorites and rejects bad subscriptions', async () => {
            // Avoid touching the real store file
            service.saveToFile = jest.fn().mockResolvedValue();
            await service.subscribe({ endpoint: 'https://example.com/ep1' }, ['  Dave Attell ', '', null]);
            const entry = service.subscriptions.get('https://example.com/ep1');
            expect(entry.favorites).toEqual(['dave attell']);

            await expect(service.subscribe(null, [])).rejects.toThrow('Invalid subscription');
        });
    });
});
