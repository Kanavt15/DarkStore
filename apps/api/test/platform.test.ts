import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/platform/config';
import { startTestApp, WEB_ORIGIN, type TestApp } from './helpers';

let api: TestApp;
beforeAll(async () => {
  api = await startTestApp();
});
afterAll(() => api.stop());

describe('requests', () => {
  it('carry an ID that a caller may supply if it is safe to log', async () => {
    const given = await request(api.app).get('/health/live').set('X-Request-Id', 'abc-123');
    expect(given.headers['x-request-id']).toBe('abc-123');

    const unsafe = await request(api.app).get('/health/live').set('X-Request-Id', 'a b{}');
    expect(unsafe.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('get a consistent error body', async () => {
    const missing = await request(api.app).get('/api/nope').expect(404);
    expect(missing.body).toEqual({
      error: { code: 'NOT_FOUND', message: expect.any(String) as string },
      requestId: missing.headers['x-request-id'],
    });

    const malformed = await request(api.app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email":')
      .expect(400);
    expect(malformed.body).toMatchObject({ error: { code: 'BAD_REQUEST' } });
  });

  it('are refused when another site makes them', async () => {
    const logout = () => request(api.app).post('/api/auth/logout');
    await logout().set('Origin', 'https://evil.example').expect(403);
    await logout().set('Origin', 'null').expect(403);
    await logout().set('Origin', WEB_ORIGIN).expect(204);
    await logout().expect(204);
  });
});

describe('health', () => {
  it('reports Redis as down without failing readiness', async () => {
    const separate = await startTestApp();
    try {
      const healthy = await request(separate.app).get('/health/ready').expect(200);
      expect(healthy.body).toEqual({ postgres: 'up', redis: 'up' });
      separate.redis.disconnect();
      const degraded = await request(separate.app).get('/health/ready').expect(200);
      expect(degraded.body).toEqual({ postgres: 'up', redis: 'down' });
    } finally {
      await separate.stop();
    }
  });
});

describe('configuration', () => {
  it('names every bad variable at once', () => {
    const load = () =>
      loadConfig({ DATABASE_URL: 'postgres://x', REDIS_URL: 'nope', JWT_SECRET: 'short' });
    expect(load).toThrow(/REDIS_URL/);
    expect(load).toThrow(/WEB_ORIGINS/);
    expect(load).toThrow(/JWT_SECRET: must be at least 32 characters/);
  });

  const valid = {
    DATABASE_URL: 'postgres://x',
    REDIS_URL: 'redis://x',
    WEB_ORIGINS: WEB_ORIGIN,
    JWT_SECRET: 'x'.repeat(32),
  };

  it('refuses live Razorpay keys, even while the mock is in use', () => {
    expect(() => loadConfig({ ...valid, RAZORPAY_KEY_ID: 'rzp_live_abc' })).toThrow(/test key/);
  });

  it('needs all three Razorpay values only when Razorpay is chosen', () => {
    expect(loadConfig({ ...valid, RAZORPAY_KEY_ID: '' }).PAYMENT_PROVIDER).toBe('mock');
    const chosen = { ...valid, PAYMENT_PROVIDER: 'razorpay', RAZORPAY_KEY_ID: 'rzp_test_abc' };
    expect(() => loadConfig(chosen)).toThrow(/RAZORPAY_KEY_SECRET.*RAZORPAY_WEBHOOK_SECRET/s);
  });
});
