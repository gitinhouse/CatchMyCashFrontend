'use client';

import {
  clearClientSession,
  isSessionExpired,
  readStoredSession,
  renewStoredSession,
  signOut,
} from '../../lib/session';

const SESSION_MESSAGES = {
  expired: 'Your session has expired. Please sign in again.',
  invalid: 'Your sign-in is no longer valid. Please sign in again.',
  signed_out: 'You have been signed out. Please sign in again.',
  not_admin: 'This account does not have admin access.',
};

const OFFLINE_MESSAGE = "Couldn't reach the server. Check your connection and try again.";

/** Fired on window when the admin's sign-in ends; the shell covers the page. */
export const ADMIN_SESSION_ENDED = 'cmc:admin-session-ended';

let leaving = false;

/**
 * The sign-in is over (signed out elsewhere, removed, refused and not
 * renewable): drop it and go to the sign-in page, which brings the admin back
 * to this page afterwards. The shell covers the console at once, so no panel
 * shows an error on the way out.
 *
 * @param {'expired'|'invalid'|'signed_out'|'not_admin'} reason
 */
export function endAdminSession(reason = 'expired') {
  if (typeof window === 'undefined' || leaving) return;
  leaving = true;
  try {
    window.dispatchEvent(new CustomEvent(ADMIN_SESSION_ENDED, { detail: { reason } }));
  } catch {
    /* the redirect below still happens */
  }
  const here = `${window.location.pathname}${window.location.search}`;
  clearClientSession();
  window.location.replace(
    `/userLogin?reason=${encodeURIComponent(reason)}&next=${encodeURIComponent(here)}`,
  );
}

/** The admin chose to sign out: end the session on the server too. */
export function signOutAdmin() {
  if (typeof window === 'undefined') return;
  leaving = true;
  signOut();
  // A full page load, so nothing of the console stays in memory.
  window.location.replace('/userLogin');
}

function sessionEnded(reason) {
  endAdminSession(reason);
  const error = new AdminApiError(SESSION_MESSAGES[reason] || SESSION_MESSAGES.expired, 401);
  error.sessionEnded = true;
  return error;
}

/** Read the sign-in the login flow stored in localStorage. */
export function getAdminSession() {
  return readStoredSession();
}

export function isAdminSession(session) {
  return session?.user?.type === 'Admin';
}

export class AdminApiError extends Error {
  /** `data` is the response body, for callers that need more than the message. */
  constructor(message, status, data = null) {
    super(message);
    this.name = 'AdminApiError';
    this.status = status;
    this.data = data;
  }
}

/** A fresh token, or an error that ends the sign-in or says the server is out of reach. */
async function renewedSession(seenToken) {
  const result = await renewStoredSession(seenToken);
  if (result.ok) return result.session;
  if (result.final) throw sessionEnded(result.reason);
  throw new AdminApiError(OFFLINE_MESSAGE, 0);
}

async function send(path, options, token) {
  try {
    return await fetch(path, {
      ...options,
      headers: {
        // A FormData body (a file upload) sets its own multipart content type.
        ...(typeof options.body === 'string' ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {}),
        Authorization: `Bearer ${token}`,
      },
      cache: 'no-store',
    });
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    throw new AdminApiError(OFFLINE_MESSAGE, 0);
  }
}

/**
 * Send a request with the admin's token, renewing it when it has run out.
 *
 * An admin stays signed in until they sign out, so a refused token is renewed
 * and the request sent again; only when renewal is refused too does the
 * console sign out. Admin endpoints refuse a token before doing anything, so
 * repeating even a POST is safe.
 */
async function authorizedFetch(path, options = {}) {
  let session = getAdminSession();
  if (!session) throw sessionEnded('signed_out');

  // Known to have run out: renew first rather than send a request that can
  // only be refused.
  if (isSessionExpired(session)) session = await renewedSession(session.token);

  const res = await send(path, options, session.token);
  if (res.status !== 401) return res;

  session = await renewedSession(session.token);
  const retried = await send(path, options, session.token);
  if (retried.status === 401) throw sessionEnded('invalid');
  return retried;
}

/**
 * Fetch an /api/admin endpoint with the stored bearer token.
 * Throws AdminApiError so callers can distinguish auth failures from data ones.
 */
export async function adminFetch(path, options = {}) {
  const res = await authorizedFetch(path, options);

  if (res.status === 204) return null;

  const contentType = res.headers.get('content-type') || '';
  const payload = contentType.includes('application/json')
    ? await res.json().catch(() => ({}))
    : await res.text();

  if (!res.ok) {
    const body = typeof payload === 'object' ? payload : null;
    if (res.status === 403 && body?.code === 'not_admin') throw sessionEnded('not_admin');
    const message = body?.error || body?.message || `Request failed (${res.status})`;
    throw new AdminApiError(message, res.status, body);
  }

  return payload;
}

/** Build a query string, skipping empty values and expanding arrays. */
export function buildQuery(params) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params || {})) {
    if (value === undefined || value === null || value === '') continue;
    if (Array.isArray(value)) {
      if (value.length) search.set(key, value.join(','));
    } else {
      search.set(key, String(value));
    }
  }
  const str = search.toString();
  return str ? `?${str}` : '';
}

/** Download a file from an authenticated admin endpoint. */
export async function adminDownload(path, filename) {
  const res = await authorizedFetch(path);

  if (!res.ok) {
    if (res.status === 403) {
      const body = await res.json().catch(() => null);
      if (body?.code === 'not_admin') throw sessionEnded('not_admin');
    }
    throw new AdminApiError(`Export failed (${res.status})`, res.status);
  }

  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
