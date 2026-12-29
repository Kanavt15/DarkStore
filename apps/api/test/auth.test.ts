import { refreshTokens, users } from '@darkstore/db';
import { eq, isNotNull } from 'drizzle-orm';
import { SignJWT, UnsecuredJWT } from 'jose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ACCESS_COOKIE, REFRESH_COOKIE } from '../src/modules/auth/cookies';
import { REUSE_GRACE_MS } from '../src/modules/auth/refresh-tokens';
import { FAILURES_PER_ACCOUNT } from '../src/modules/auth/routes';
import { cookiePair, PASSWORD, setCookie, startTestApp, type TestApp } from './helpers';

let api: TestApp;
beforeAll(async () => {
  api = await startTestApp();
});
afterAll(() => api.stop());

const customer = { email: 'customer@darkstore.test', password: PASSWORD };

const login = (body: object = customer) => request(api.app).post('/api/auth/login').send(body);
const refresh = (cookie: string) =>
  request(api.app).post('/api/auth/refresh').set('Cookie', cookie);
const me = (cookie: string) => request(api.app).get('/api/auth/me').set('Cookie', cookie);

/** Makes every used token look as if it was used before the grace window. */
const agePastGrace = () =>
  api.db
    .update(refreshTokens)
    .set({ usedAt: new Date(Date.now() - REUSE_GRACE_MS - 1000) })
    .where(isNotNull(refreshTokens.usedAt));

describe('login', () => {
  it('returns the user and sets cookies that scripts cannot read', async () => {
    const response = await login().expect(200);

    expect(response.body).toEqual({
      user: {
        id: expect.any(String) as string,
        email: customer.email,
        name: 'Asha Rao',
        role: 'CUSTOMER',
        storeId: null,
      },
    });
    const access = setCookie(response, ACCESS_COOKIE);
    expect(access).toMatch(/HttpOnly/);
    expect(access).toMatch(/SameSite=Lax/);
    expect(access).toMatch(/Max-Age=600/);
    const refreshCookie = setCookie(response, REFRESH_COOKIE);
    expect(refreshCookie).toMatch(/HttpOnly/);
    expect(refreshCookie).toMatch(/SameSite=Strict/);
    expect(refreshCookie).toMatch(/Path=\/api\/auth/);
  });

  it('marks cookies Secure in production', async () => {
    const production = await startTestApp({ NODE_ENV: 'production' });
    try {
      const response = await request(production.app)
        .post('/api/auth/login')
        .send(customer)
        .expect(200);
      expect(setCookie(response, ACCESS_COOKIE)).toMatch(/Secure/);
      expect(setCookie(response, REFRESH_COOKIE)).toMatch(/Secure/);
    } finally {
      await production.stop();
    }
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    const wrongPassword = await login({ ...customer, password: 'nope' }).expect(401);
    const unknownEmail = await login({ email: 'nobody@darkstore.test', password: 'x' }).expect(401);
    const { error } = wrongPassword.body as { error: unknown };
    expect(error).toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect((unknownEmail.body as { error: unknown }).error).toEqual(error);
  });

  it('explains which fields are invalid', async () => {
    const response = await login({ email: 'nope' }).expect(400);
    expect(response.body).toMatchObject({
      error: {
        code: 'VALIDATION_FAILED',
        details: {
          email: ['Enter a valid email address'],
          password: expect.any(Array) as string[],
        },
      },
    });
  });
});

describe('access tokens', () => {
  it('identify the user', async () => {
    const response = await login();
    const session = await me(cookiePair(response, ACCESS_COOKIE)).expect(200);
    expect(session.body).toMatchObject({ user: { email: customer.email } });
  });

  it('are refused when missing, forged, unsigned or expired', async () => {
    await request(api.app).get('/api/auth/me').expect(401);

    const claims = { role: 'MANAGER', storeId: api.storeId };
    const subject = '00000000-0000-4000-8000-000000000000';
    const signWith = (secret: string, expires: number) =>
      new SignJWT(claims)
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject(subject)
        .setIssuer('darkstore')
        .setExpirationTime(expires)
        .sign(new TextEncoder().encode(secret));
    const now = Math.floor(Date.now() / 1000);

    const badTokens = [
      'not-a-token',
      await signWith('some-other-secret-that-is-long-enough', now + 60),
      await signWith(api.config.JWT_SECRET, now - 1),
      new UnsecuredJWT(claims)
        .setSubject(subject)
        .setIssuer('darkstore')
        .setExpirationTime(now + 60)
        .encode(),
    ];
    for (const token of badTokens) await me(`${ACCESS_COOKIE}=${token}`).expect(401);

    // The same claims, properly signed and current, get past the token check.
    const valid = await signWith(api.config.JWT_SECRET, now + 60);
    await request(api.app)
      .get('/api/manager/overview')
      .set('Cookie', `${ACCESS_COOKIE}=${valid}`)
      .expect(200);
  });
});

describe('refresh tokens', () => {
  it('are replaced on every use and stored only as a hash', async () => {
    const first = cookiePair(await login(), REFRESH_COOKIE);
    const response = await refresh(first).expect(200);
    const second = cookiePair(response, REFRESH_COOKIE);

    expect(second).not.toBe(first);
    await me(cookiePair(response, ACCESS_COOKIE)).expect(200);

    const stored = await api.db.select({ hash: refreshTokens.tokenHash }).from(refreshTokens);
    const raw = second.split('=')[1]!;
    expect(stored.some(({ hash }) => hash === raw)).toBe(false);
    expect(stored.every(({ hash }) => /^[0-9a-f]{64}$/.test(hash))).toBe(true);
  });

  it('end the whole session when an old one is used again', async () => {
    const stolen = cookiePair(await login(), REFRESH_COOKIE);
    const current = cookiePair(await refresh(stolen).expect(200), REFRESH_COOKIE);
    const otherDevice = cookiePair(await login(), REFRESH_COOKIE);
    await agePastGrace();

    await refresh(stolen).expect(401);
    await refresh(current).expect(401);
    // Signing in elsewhere is a separate session and carries on.
    await refresh(otherDevice).expect(200);
  });

  it('survive several tabs refreshing at the same moment', async () => {
    const token = cookiePair(await login(), REFRESH_COOKIE);
    const responses = await Promise.all(Array.from({ length: 5 }, () => refresh(token)));
    expect(responses.map((response) => response.status)).toEqual([200, 200, 200, 200, 200]);
    for (const response of responses) {
      await refresh(cookiePair(response, REFRESH_COOKIE)).expect(200);
    }
  });

  it('are refused when missing, unknown or expired', async () => {
    await request(api.app).post('/api/auth/refresh').expect(401);
    await refresh(`${REFRESH_COOKIE}=unknown`).expect(401);

    const token = cookiePair(await login(), REFRESH_COOKIE);
    await api.db.update(refreshTokens).set({ expiresAt: new Date(Date.now() - 1000) });
    await refresh(token).expect(401);
  });

  it('pick up a role change', async () => {
    const [user] = await api.db.select().from(users).where(eq(users.email, customer.email));
    const token = cookiePair(await login(), REFRESH_COOKIE);
    const promote = { role: 'MANAGER' as const, storeId: api.storeId };
    await api.db.update(users).set(promote).where(eq(users.id, user!.id));
    try {
      const response = await refresh(token).expect(200);
      expect(response.body).toMatchObject({ user: { role: 'MANAGER' } });
    } finally {
      await api.db
        .update(users)
        .set({ role: 'CUSTOMER', storeId: null })
        .where(eq(users.id, user!.id));
    }
  });
});

describe('logout', () => {
  it('ends the session on the server, not only in the browser', async () => {
    const token = cookiePair(await login(), REFRESH_COOKIE);
    const response = await request(api.app)
      .post('/api/auth/logout')
      .set('Cookie', token)
      .expect(204);
    expect(setCookie(response, ACCESS_COOKIE)).toMatch(/Expires=Thu, 01 Jan 1970/);
    await refresh(token).expect(401);
  });
});

describe('login rate limit', () => {
  const from = (address: string, body: object) => login(body).set('X-Forwarded-For', address);

  it('blocks repeated failures for one account from one address only', async () => {
    const wrong = { ...customer, password: 'nope' };
    for (let i = 0; i < FAILURES_PER_ACCOUNT; i++) await from('203.0.113.1', wrong).expect(401);

    const blocked = await from('203.0.113.1', customer).expect(429);
    expect(blocked.body).toMatchObject({
      error: { code: 'RATE_LIMITED', details: { retryAfterSeconds: expect.any(Number) as number } },
    });
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);

    await from('203.0.113.2', customer).expect(200);
    await from('203.0.113.1', { ...customer, email: 'picker@darkstore.test' }).expect(200);
  });

  it('forgets earlier failures after a successful login', async () => {
    const wrong = { ...customer, password: 'nope' };
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < FAILURES_PER_ACCOUNT - 1; i++) {
        await from('203.0.113.3', wrong).expect(401);
      }
      await from('203.0.113.3', customer).expect(200);
    }
  });

  it('keeps limiting when Redis is down', async () => {
    const offline = await startTestApp();
    try {
      offline.redis.disconnect();
      const attempt = () =>
        request(offline.app)
          .post('/api/auth/login')
          .send({ ...customer, password: 'nope' });
      for (let i = 0; i < FAILURES_PER_ACCOUNT; i++) await attempt().expect(401);
      await attempt().expect(429);
    } finally {
      await offline.stop();
    }
  });
});
