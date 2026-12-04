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
