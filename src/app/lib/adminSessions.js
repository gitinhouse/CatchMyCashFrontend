import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import AdminSession from '../models/adminSession';

/**
 * Admin sign-ins that last until the admin signs out.
 *
 * The access token (a JWT in the browser's localStorage) keeps its usual
 * lifetime. Alongside it, an admin's sign-in starts a session: a random secret
 * in an httpOnly cookie, sent only to /api/auth/session/*. The console uses
 * the cookie and its token to get a new token whenever the old one runs out.
 * Neither works without the other: the cookie can't be read by page scripts,
 * and a token on its own expires as before.
 */

export const ADMIN_SESSION_COOKIE = 'cmc_admin_session';
const COOKIE_PATH = '/api/auth/session';
const DEFAULT_IDLE_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** How long a signed-in browser may go unused before it must sign in again. */
export function adminSessionIdleMs() {
  const days = Number(process.env.ADMIN_SESSION_IDLE_DAYS);
  return (Number.isFinite(days) && days > 0 ? Math.min(days, 365) : DEFAULT_IDLE_DAYS) * DAY_MS;
}

/**
 * The access token a sign-in carries: the same claims and lifetime as always,
 * so everything that reads it works unchanged.
 */
export function signAccessToken(account) {
  return jwt.sign(
    {
      id: account._id,
      email: account.userEmail,
      type: account.userType,
      user_id: account.user_id,
    },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '1d' },
  );
}

/** The `user` block of a sign-in response. */
export function signedInUser(account) {
  return {
    id: account._id,
    email: account.userEmail,
    type: account.userType,
    user_id: account.user_id,
    user_type: 'Old',
  };
}

const hashSecret = (secret) => crypto.createHash('sha256').update(String(secret)).digest('hex');

/** Start a session for an admin who has just signed in; returns the cookie's secret. */
export async function startAdminSession(account, req) {
  const secret = crypto.randomBytes(32).toString('base64url');
  const now = new Date();
  await AdminSession.create({
    login_id: account._id,
    token_hash: hashSecret(secret),
    created_at: now,
    last_used_at: now,
    expires_at: new Date(now.getTime() + adminSessionIdleMs()),
    user_agent: String(req.headers.get('user-agent') || '').slice(0, 300),
  });
  return secret;
}

/** The session this browser's cookie names, with the cookie's secret; null when none. */
export async function findAdminSession(req) {
  const secret = req.cookies.get(ADMIN_SESSION_COOKIE)?.value;
  if (!secret) return null;
  const session = await AdminSession.findOne({ token_hash: hashSecret(secret) });
  return session ? { session, secret } : null;
}

/** Push a live session's idle expiry out again. False when it has already ended. */
export async function extendAdminSession(session) {
  const now = new Date();
  const { matchedCount } = await AdminSession.updateOne(
    { _id: session._id, expires_at: { $gt: now } },
    { $set: { last_used_at: now, expires_at: new Date(now.getTime() + adminSessionIdleMs()) } },
  );
  return matchedCount > 0;
}

/** End every browser session of an account, e.g. after its password is reset. */
export async function endAdminSessionsFor(loginId) {
  await AdminSession.deleteMany({ login_id: loginId });
}

/**
 * The account a request's bearer token names, its signature checked but not
 * its age: an expired token still says whose session is being renewed.
 */
export function bearerClaims(req) {
  const header = req.headers.get('authorization') || '';
  if (!header.startsWith('Bearer ')) return null;
  try {
    return jwt.verify(header.slice(7).trim(), process.env.JWT_SECRET, { ignoreExpiration: true });
  } catch {
    return null;
  }
}

const firstValue = (value) => String(value || '').split(',')[0].trim().toLowerCase();

// Whether the visitor came in over https. This server only speaks http behind
// a proxy, so the proxy's headers say (a CDN's own header first, as in
// canonicalRedirect.js); without one, the canonical site is https.
function visitorUsesHttps(req) {
  try {
    const scheme = JSON.parse(req.headers.get('cf-visitor') || '{}').scheme;
    if (scheme) return String(scheme).toLowerCase() === 'https';
  } catch {
    // Malformed; the generic headers decide.
  }
  const forwarded =
    firstValue(req.headers.get('cloudfront-forwarded-proto')) ||
    firstValue(req.headers.get('x-forwarded-proto'));
  if (forwarded === 'https') return true;
  try {
    const site = new URL(process.env.NEXT_PUBLIC_SITE_URL || 'https://catchmycash.com');
    const bare = (host) => host.replace(/:\d+$/, '').replace(/^www\./, '');
    const host = firstValue(req.headers.get('x-forwarded-host')) || firstValue(req.headers.get('host'));
    return site.protocol === 'https:' && bare(host) === bare(site.host.toLowerCase());
  } catch {
    return false;
  }
}

function cookieOptions(req, maxAgeSeconds) {
  return {
    httpOnly: true,
    sameSite: 'strict',
    secure: visitorUsesHttps(req),
    path: COOKIE_PATH,
    maxAge: maxAgeSeconds,
    ...(maxAgeSeconds === 0 ? { expires: new Date(0) } : {}),
  };
}

export function setAdminSessionCookie(res, req, secret) {
  res.cookies.set(ADMIN_SESSION_COOKIE, secret, cookieOptions(req, Math.floor(adminSessionIdleMs() / 1000)));
}

export function clearAdminSessionCookie(res, req) {
  res.cookies.set(ADMIN_SESSION_COOKIE, '', cookieOptions(req, 0));
}
