import { randomBytes } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import type { RequestHandler } from 'express';
import type { ServeHttpContext } from './serve-http.ts';

type OwnerContext = Pick<ServeHttpContext, 'adminSessions' | 'adminCookie' | 'issuerUrl'>;
type AccessConfig = { issuer: string; audience: string; email: string };

export function cloudflareOwnerLogin(config: AccessConfig, ctx: OwnerContext,
  keys: JWTVerifyGetKey = createRemoteJWKSet(new URL(`${config.issuer}/cdn-cgi/access/certs`)),
): RequestHandler {
  const issuer = new URL(config.issuer);
  if (issuer.protocol !== 'https:' || !issuer.hostname.endsWith('.cloudflareaccess.com')
    || issuer.origin !== config.issuer || !config.audience || !config.email) {
    throw new Error('Invalid Cloudflare owner login configuration');
  }
  return async (req, res) => {
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    // Browser-only, same-origin login; service credentials never grant ownership.
    if (req.get('origin') !== ctx.issuerUrl.origin) {
      res.status(403).json({ error: 'Same-origin owner login required' });
      return;
    }
    const token = req.get('cf-access-jwt-assertion');
    if (!token || token.length > 16384) {
      res.status(401).json({ error: 'Cloudflare owner sign-in required' });
      return;
    }
    try {
      const { payload } = await jwtVerify(token, keys, {
        algorithms: ['RS256'], issuer: config.issuer, audience: config.audience,
        requiredClaims: ['exp', 'iat', 'sub'],
      });
      if (payload.type !== 'app' || typeof payload.email !== 'string'
        || payload.email.toLowerCase() !== config.email.toLowerCase()
        || !payload.sub || payload.iat! > Date.now() / 1000 + 5) {
        throw new Error('Not the configured owner identity');
      }
      // Never outlive the Access assertion that authorized this session.
      const lifetime = Math.min(payload.exp! * 1000 - Date.now(), 7 * 86400_000);
      if (lifetime <= 0) throw new Error('Expired identity');
      for (const [id, expiry] of ctx.adminSessions) {
        if (expiry <= Date.now()) ctx.adminSessions.delete(id);
      }
      const sessionId = randomBytes(32).toString('hex');
      ctx.adminSessions.set(sessionId, Date.now() + lifetime);
      res.locals.ownerAuthenticated = true;
      res.cookie('gbrain_admin', sessionId, ctx.adminCookie(req, lifetime));
      res.json({ authenticated: true });
    } catch {
      res.status(401).json({ error: 'Cloudflare owner sign-in could not be verified' });
    }
  };
}

export function mountCloudflareOwnerLogin(app: import('express').Express, ctx: ServeHttpContext) {
  const issuer = process.env.GBRAIN_CF_ACCESS_ISSUER;
  const audience = process.env.GBRAIN_CF_ACCESS_AUD;
  const email = process.env.GBRAIN_CF_OWNER_EMAIL;
  if (!issuer && !audience && !email) return;
  if (!issuer || !audience || !email) throw new Error('Incomplete Cloudflare owner login configuration');
  const { adminLimits } = ctx;
  app.post('/admin/access-login', adminLimits.total, adminLimits.failures,
    cloudflareOwnerLogin({ issuer, audience, email }, ctx));
}
