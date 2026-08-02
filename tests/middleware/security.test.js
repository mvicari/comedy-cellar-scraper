const express = require('express');
const request = require('supertest');

jest.mock('../../config', () => ({
    cors: { origin: true, credentials: true },
    security: { helmet: { contentSecurityPolicy: false } }
}));

const { setupSecurity } = require('../../middleware/security');

describe('security middleware', () => {
    test('applies CORS, Helmet, and the additional browser security headers', async () => {
        const app = express();
        jest.spyOn(console, 'log').mockImplementation(() => {});
        setupSecurity(app);
        app.get('/', (req, res) => res.json({ ok: true }));

        const response = await request(app)
            .get('/')
            .set('Origin', 'https://example.com');

        expect(response.status).toBe(200);
        expect(response.headers['access-control-allow-origin']).toBe('https://example.com');
        expect(response.headers['access-control-allow-credentials']).toBe('true');
        expect(response.headers['x-content-type-options']).toBe('nosniff');
        expect(response.headers['x-frame-options']).toBe('DENY');
        expect(response.headers['x-xss-protection']).toBe('1; mode=block');
        expect(response.headers['referrer-policy']).toBe('strict-origin-when-cross-origin');
    });
});
