'use client';

/**
 * Tear down the client-side session.
 *
 * Clears everything the app has put in localStorage — not just the auth token —
 * so no claim, property or document state survives a sign-out on a shared
 * machine. Storage access can throw in private-browsing modes, so each step is
 * guarded independently.
 *
 * Callers are responsible for resetting in-memory stores and redirecting.
 */
export function clearClientSession() {
  if (typeof window === 'undefined') return;

  try {
    localStorage.clear();
  } catch (error) {
    // Private mode or blocked storage — fall back to removing the auth key.
    try {
      localStorage.removeItem('userLogin');
    } catch {
      /* nothing more we can do */
    }
  }

  try {
    sessionStorage.clear();
  } catch {
    /* sessionStorage may be unavailable for the same reasons */
  }

  // Keeps SiteHeader and any other auth-aware component in sync.
  try {
    window.dispatchEvent(new Event('authChange'));
  } catch {
    /* ignore */
  }
}

/**
 * The claims inside a JWT, read without checking its signature — the server
 * does that. Null when the token cannot be read.
 */
export function readTokenClaims(token) {
  try {
    const part = String(token || '').split('.')[1];
    if (!part) return null;
    const base64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const json = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, '='));
    const claims = JSON.parse(json);
    return claims && typeof claims === 'object' ? claims : null;
  } catch {
    return null;
  }
}

/**
 * When a stored session (`{ token, received_at? }`) stops being accepted, in
 * this device's milliseconds, or null when the token does not say.
 *
 * Timed from when the token arrived here when that is known, so a device whose
 * clock is off neither ends a fresh session nor keeps a stale one.
 */
export function sessionExpiresAt(session) {
  const claims = readTokenClaims(session?.token);
  if (!claims || typeof claims.exp !== 'number') return null;
  if (typeof session.received_at === 'number' && typeof claims.iat === 'number') {
    return session.received_at + (claims.exp - claims.iat) * 1000;
  }
  return claims.exp * 1000;
}

export function isSessionExpired(session) {
  const expiresAt = sessionExpiresAt(session);
  return expiresAt !== null && expiresAt <= Date.now();
}

/**
 * When a stored session is due for renewal, in this device's milliseconds:
 * halfway through its token's life, so it never runs out while in use. Null
 * when the token does not say.
 */
export function sessionRenewAt(session) {
  const expiresAt = sessionExpiresAt(session);
  if (expiresAt === null) return null;
  const claims = readTokenClaims(session.token);
  const lifetimeMs = typeof claims?.iat === 'number' ? (claims.exp - claims.iat) * 1000 : 0;
  return lifetimeMs > 0 ? expiresAt - lifetimeMs / 2 : expiresAt;
}

/** Which account a stored session is for, or '' when it does not say. */
export function sessionAccountId(session) {
  return String(session?.user?.id || readTokenClaims(session?.token)?.id || '');
}

const STORAGE_KEY = 'userLogin';

/** The sign-in this device has stored ({ token, user, received_at? }), or null. */
export function readStoredSession() {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed?.token ? parsed : null;
  } catch {
    return null;
  }
}

let renewal = null;

/**
 * Trade the stored admin sign-in for a fresh token, before or after it runs
 * out. The server keeps an admin's sign-in going until they sign out; calls
 * made while a renewal is under way share it.
 *
 * `seenToken` is the token the caller found wanting. When something else (a
 * call in this tab, or another tab) has already put a live one in its place,
 * that one is used without asking the server again.
 *
 * Resolves to { ok: true, session } or { ok: false, final, reason }. With
 * `final` the sign-in is over and reason is 'expired', 'invalid', 'not_admin'
 * or 'signed_out'. Otherwise the server could not be reached or did not
 * decide, and the stored sign-in is left as it was.
 */
export function renewStoredSession(seenToken) {
  if (!renewal) {
    renewal = renewOnce(seenToken).finally(() => {
      renewal = null;
    });
  }
  return renewal;
}

async function renewOnce(seenToken) {
  const current = readStoredSession();
  if (!current) return { ok: false, final: true, reason: 'signed_out' };
  if (seenToken && current.token !== seenToken && !isSessionExpired(current)) {
    return { ok: true, session: current };
  }

  let res;
  let body = null;
  try {
    res = await fetch('/api/auth/session/refresh', {
      method: 'POST',
      headers: { Authorization: `Bearer ${current.token}` },
      credentials: 'same-origin',
      cache: 'no-store',
    });
    body = await res.json().catch(() => null);
  } catch {
    return { ok: false, final: false, reason: 'offline' };
  }

  // Signed out, or signed in again, while the request was out: the answer is
  // for a sign-in this device no longer has, so it is not stored.
  const latest = readStoredSession();
  if (!latest) return { ok: false, final: true, reason: 'signed_out' };
  if (latest.token !== current.token) {
    return isSessionExpired(latest)
      ? { ok: false, final: false, reason: 'changed' }
      : { ok: true, session: latest };
  }

  if (res.ok && body?.token) {
    const next = {
      ...current,
      token: body.token,
      user: body.user || current.user,
      renewable: true,
      // Timed from here, like a sign-in: see sessionExpiresAt.
      received_at: Date.now(),
    };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      return { ok: false, final: false, reason: 'storage' };
    }
    return { ok: true, session: next };
  }

  if (res.status >= 500 || res.status === 408 || res.status === 429) {
    return { ok: false, final: false, reason: 'unavailable' };
  }
  const code = body?.code;
  const reason =
    code === 'not_admin'
      ? 'not_admin'
      : code === 'token_invalid' || code === 'session_mismatch'
        ? 'invalid'
        : 'expired';
  return { ok: false, final: true, reason };
}

let pendingSignOut = null;

/**
 * Sign out: end the admin session on the server, when there is one, and
 * clear everything stored on this device. The server request outlives a page
 * change.
 */
export function signOut() {
  if (typeof window === 'undefined') return;
  const token = readStoredSession()?.token;
  try {
    pendingSignOut = fetch('/api/auth/session/logout', {
      method: 'POST',
      keepalive: true,
      credentials: 'same-origin',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
      .catch(() => {})
      .finally(() => {
        pendingSignOut = null;
      });
  } catch {
    // Signing out of this device still happens below.
  }
  clearClientSession();
}

/**
 * Wait, briefly, for a sign-out still on its way to the server: its answer
 * clears the session cookie, which must not land after the next sign-in's.
 */
export async function settleSignOut(timeoutMs = 3000) {
  if (!pendingSignOut) return;
  await Promise.race([pendingSignOut, new Promise((resolve) => setTimeout(resolve, timeoutMs))]);
}
