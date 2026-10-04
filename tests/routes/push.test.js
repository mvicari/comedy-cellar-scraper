const express = require('express');
const request = require('supertest');

jest.mock('../../utils/logger', () => ({
    child: () => ({
        info: jest.fn(),
        error: jest.fn(),
        debug: jest.fn(),
        warn: jest.fn()
    })
}));

function loadRoutes(service) {
    jest.resetModules();
    const routes = require('../../routes/push');
    if (service !== undefined) routes.initializePushRoutes(service);
    const app = express();
    app.use(express.json());
    app.use(routes.router);
    return app;
}

describe('push routes', () => {
    test.each(['/push/public-key', '/push/subscribe', '/push/unsubscribe'])(
        'returns 503 when push is disabled for %s',
        async (path) => {
            const response = path.endsWith('public-key')
                ? await request(loadRoutes({ enabled: false })).get(path)
                : await request(loadRoutes({ enabled: false })).post(path).send({});
            expect(response.status).toBe(503);
            expect(response.body).toEqual({ error: 'Push notifications not configured' });
        }
    );

    test('returns the configured VAPID public key', async () => {
        const response = await request(loadRoutes({ enabled: true, publicKey: 'public-key' }))
            .get('/push/public-key');
        expect(response.status).toBe(200);
        expect(response.body).toEqual({ publicKey: 'public-key' });
    });

    test('validates subscription endpoints and persists valid subscriptions', async () => {
        const service = { enabled: true, subscribe: jest.fn().mockResolvedValue(undefined) };
        const app = loadRoutes(service);
        for (const body of [{}, { subscription: {} }, { subscription: { endpoint: 'http://insecure.test' } }]) {
            const invalid = await request(app).post('/push/subscribe').send(body);
            expect(invalid.status).toBe(400);
            expect(invalid.body).toEqual({ error: 'Invalid subscription' });
        }

        const subscription = { endpoint: 'https://push.example/sub/1', keys: { auth: 'a' } };
        const response = await request(app).post('/push/subscribe').send({ subscription, favorites: ['Alice'] });
        expect(response.status).toBe(200);
        expect(response.body).toEqual({ success: true });
        expect(service.subscribe).toHaveBeenCalledWith(subscription, ['Alice']);
    });

    test('rejects private/IP-literal endpoints, oversized fields and extra-large favorites lists', async () => {
        const service = { enabled: true, subscribe: jest.fn().mockResolvedValue(undefined) };
        const app = loadRoutes(service);
        const bad = [
            { subscription: { endpoint: 'https://127.0.0.1/x' } },
            { subscription: { endpoint: 'https://localhost/x' } },
            { subscription: { endpoint: 'https://[::1]/x' } },
            { subscription: { endpoint: 'https://intranet/x' } },
            { subscription: { endpoint: 'https://push.example/' + 'a'.repeat(3000) } },
            { subscription: { endpoint: 'https://push.example/x', keys: { auth: 'a'.repeat(300) } } },
            { subscription: { endpoint: 'https://push.example/x' }, favorites: 'nope' },
            { subscription: { endpoint: 'https://push.example/x' }, favorites: new Array(501).fill('a') }
        ];
        for (const body of bad) {
            const response = await request(app).post('/push/subscribe').send(body);
            expect(response.status).toBe(400);
        }
        expect(service.subscribe).not.toHaveBeenCalled();
    });

    test('stores only the known subscription fields', async () => {
        const service = { enabled: true, subscribe: jest.fn().mockResolvedValue(undefined) };
        const subscription = {
            endpoint: 'https://push.example/sub/1',
            keys: { p256dh: 'p', auth: 'a', junk: 'x'.repeat(1000) },
            junk: { big: true }
        };
        await request(loadRoutes(service)).post('/push/subscribe').send({ subscription });
        expect(service.subscribe).toHaveBeenCalledWith(
            { endpoint: 'https://push.example/sub/1', keys: { p256dh: 'p', auth: 'a' } },
            undefined
        );
    });

    test('returns a stable failure when subscription persistence fails', async () => {
        const service = { enabled: true, subscribe: jest.fn().mockRejectedValue(new Error('disk full')) };
        const response = await request(loadRoutes(service)).post('/push/subscribe').send({
            subscription: { endpoint: 'https://push.example/sub/1' }
        });
        expect(response.status).toBe(500);
        expect(response.body).toEqual({ error: 'Failed to store subscription' });
    });

    test('validates, removes, and reports subscriptions', async () => {
        const service = { enabled: true, unsubscribe: jest.fn().mockResolvedValue(true) };
        const app = loadRoutes(service);
        const invalid = await request(app).post('/push/unsubscribe').send({ endpoint: 123 });
        expect(invalid.status).toBe(400);
        expect(invalid.body).toEqual({ error: 'Invalid endpoint' });

        const response = await request(app).post('/push/unsubscribe').send({ endpoint: 'https://push.example/sub/1' });
        expect(response.status).toBe(200);
        expect(response.body).toEqual({ success: true, removed: true });
        expect(service.unsubscribe).toHaveBeenCalledWith('https://push.example/sub/1');
    });

    test('returns a stable failure when unsubscribe fails', async () => {
        const service = { enabled: true, unsubscribe: jest.fn().mockRejectedValue(new Error('disk full')) };
        const response = await request(loadRoutes(service)).post('/push/unsubscribe').send({
            endpoint: 'https://push.example/sub/1'
        });
        expect(response.status).toBe(500);
        expect(response.body).toEqual({ error: 'Failed to remove subscription' });
    });
});
