import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import express from 'express';
import cookieParser from 'cookie-parser';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { cloudflareOwnerLogin } from '../src/commands/serve-http-cloudflare-owner.ts';
import { createRequireAdmin } from '../src/commands/serve-http-admin-api.ts';

const issuer = 'https://example.cloudflareaccess.com';
const audience = 'gbrain-test-audience';
const origin = 'https://gbrain.example.com';
const email = 'owner@example.com';
const sessions = new Map<string, number>();
let key: Awaited<ReturnType<typeof generateKeyPair>>;
let foreignKey: Awaited<ReturnType<typeof generateKeyPair>>;
let server: import('node:http').Server;
let base: string;

async function token(overrides: Record<string, unknown> = {}, foreign = false) {
  const now = Math.floor(Date.now() / 1000);
  const claims = { iss: issuer, aud: audience, email, type: 'app', sub: 'owner-id',
    iat: now, exp: now + 300, ...overrides };
  return new SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: 'access-key' })
    .sign((foreign ? foreignKey : key).privateKey);
}

async function login(jwt?: string, requestOrigin: string | null = origin, extra = {}) {
  return fetch(base + '/admin/access-login', { method: 'POST', headers: {
    ...(jwt ? { 'cf-access-jwt-assertion': jwt } : {}),
    ...(requestOrigin ? { Origin: requestOrigin } : {}), ...extra,
  } });
}

beforeAll(async () => {
  key = await generateKeyPair('RS256'); foreignKey = await generateKeyPair('RS256');
  const publicKey = { ...await exportJWK(key.publicKey), kid: 'access-key', alg: 'RS256' };
  const app = express(); app.use(cookieParser());
  app.post('/admin/access-login', cloudflareOwnerLogin({ issuer, audience, email }, {
    adminSessions: sessions, issuerUrl: new URL(origin),
    adminCookie: (_req, maxAge) => ({ httpOnly: true, sameSite: 'strict', secure: true,
      path: '/admin', maxAge }),
  }, createLocalJWKSet({ keys: [publicKey] })));
  app.get('/admin/api/stats', createRequireAdmin(sessions), (_req, res) => res.json({ ok: true }));
  app.post('/mcp', (_req, res) => res.status(401).json({ error: 'Native token still required' }));
  server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as import('node:net').AddressInfo).port}`;
});
afterAll(async () => { await new Promise<void>(resolve => server.close(() => resolve())); });

describe('Cloudflare owner login', () => {
  test('only a signed owner identity creates a normal native owner session', async () => {
    const response = await login(await token());
    expect(response.status).toBe(200);
    const cookie = response.headers.get('set-cookie')!;
    expect(cookie).toContain('HttpOnly'); expect(cookie).toContain('Secure');
    expect(cookie).toContain('SameSite=Strict'); expect(cookie).toContain('Path=/admin');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(Number(cookie.match(/Max-Age=(\d+)/)![1])).toBeLessThanOrEqual(300);
    const nativeCookie = cookie.split(';')[0];
    expect((await fetch(base + '/admin/api/stats', { headers: { Cookie: nativeCookie } })).status).toBe(200);
    expect((await fetch(base + '/mcp', { method: 'POST', headers: { Cookie: nativeCookie } })).status).toBe(401);
  });

  test('unsigned headers and service identity do not grant ownership', async () => {
    for (const response of [
      await login(), await login('not-a-jwt'),
      await login(undefined, origin, { 'cf-access-authenticated-user-email': email }),
      await login(await token({ email: undefined, sub: 'service-token-id' })),
    ]) { expect(response.status).toBe(401); expect(response.headers.has('set-cookie')).toBe(false); }
    expect((await fetch(base + '/admin/api/stats')).status).toBe(401);
  });

  test('rejects forged, wrong-issuer, wrong-audience, wrong-email and expired assertions', async () => {
    const now = Math.floor(Date.now() / 1000);
    const rejected = [await token({}, true)];
    for (const claims of [
      { iss: 'https://other.cloudflareaccess.com' }, { aud: 'paperclip-audience' },
      { email: 'other@example.com' }, { type: 'org' }, { exp: now - 1 },
      { exp: undefined }, { sub: undefined }, { iat: undefined },
      { nbf: now + 300 }, { iat: now + 300 },
    ]) rejected.push(await token(claims));
    for (const jwt of rejected) {
      const response = await login(jwt);
      expect(response.status).toBe(401); expect(response.headers.has('set-cookie')).toBe(false);
    }
  });

  test('cross-origin or originless requests cannot create sessions', async () => {
    for (const requestOrigin of [null, 'https://evil.example']) {
      const response = await login(await token(), requestOrigin);
      expect(response.status).toBe(403); expect(response.headers.has('set-cookie')).toBe(false);
    }
  });
});
