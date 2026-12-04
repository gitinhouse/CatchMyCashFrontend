'use client';

import { clearClientSession } from '../../lib/session';

const SESSION_MESSAGES = {
  expired: 'Your session has expired. Please sign in again.',
  invalid: 'Your sign-in is no longer valid. Please sign in again.',
};

let leaving = false;

/**
 * The stored sign-in no longer works (it ran out, or this server does not
 * accept it): drop it and go to the sign-in page, which brings the admin back
 * to this page afterwards. Without this every panel would just show the API's
 * "Invalid or expired token".
 *
 * @param {'expired'|'invalid'} reason
 */
export function endAdminSession(reason = 'expired') {
  if (typeof window === 'undefined' || leaving) return;
  leaving = true;
  const here = `${window.location.pathname}${window.location.search}`;
  clearClientSession();
  window.location.replace(
    `/userLogin?reason=${encodeURIComponent(reason)}&next=${encodeURIComponent(here)}`,
  );
}

/** Admin endpoints answer 401 only when the token was refused. */
function sessionRefused(payload) {
  const reason = payload?.code === 'token_invalid' ? 'invalid' : 'expired';
  endAdminSession(reason);
  return new AdminApiError(SESSION_MESSAGES[reason], 401, payload);
}

/** Read the JWT the login flow stored in localStorage. */
export function getAdminSession() {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem('userLogin');
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.token) return null;
    return parsed;
  } catch {
    return null;
  }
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

/**
 * Fetch an /api/admin endpoint with the stored bearer token.
 * Throws AdminApiError so callers can distinguish auth failures from data ones.
 */
export async function adminFetch(path, options = {}) {
  const session = getAdminSession();
  if (!session?.token) throw sessionRefused(null);

  const res = await fetch(path, {
    ...options,
    headers: {
      // A FormData body (a file upload) sets its own multipart content type.
      ...(typeof options.body === 'string' ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
      Authorization: `Bearer ${session.token}`,
    },
    cache: 'no-store',
  });

  if (res.status === 204) return null;

  const contentType = res.headers.get('content-type') || '';
  const payload = contentType.includes('application/json')
    ? await res.json().catch(() => ({}))
    : await res.text();

  if (!res.ok) {
    if (res.status === 401) throw sessionRefused(typeof payload === 'object' ? payload : null);
    const message =
      (typeof payload === 'object' && (payload.error || payload.message)) ||
      `Request failed (${res.status})`;
    throw new AdminApiError(message, res.status, typeof payload === 'object' ? payload : null);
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
  const session = getAdminSession();
  if (!session?.token) throw sessionRefused(null);

  const res = await fetch(path, {
    headers: { Authorization: `Bearer ${session.token}` },
    cache: 'no-store',
  });

  if (res.status === 401) {
    throw sessionRefused(await res.json().catch(() => null));
  }
  if (!res.ok) {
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
