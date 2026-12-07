'use client';

import { useEffect } from 'react';
import { endAdminSession, getAdminSession } from './api';
import { renewStoredSession, sessionAccountId, sessionRenewAt } from '../../lib/session';

const CHECK_EVERY_MS = 30_000;
const RECHECK_EVERY_MS = 60 * 60_000;
const MAX_RETRY_DELAY_MS = 10 * 60_000;

/**
 * Keeps the admin signed in while the console is open, and signs this tab
 * out as soon as its sign-in is gone.
 *
 * - The token is renewed halfway through its life, so it never runs out in
 *   the middle of work, and at least hourly, so a sign-in ended on the server
 *   (password reset, no longer an admin) does not linger here. This is
 *   checked every 30 seconds, and whenever the tab comes back into view or
 *   the device comes back online, because timers sleep with the device.
 *   Only sign-ins the server marked renewable are renewed ahead of time; one
 *   from before admin sessions existed runs its course, then the admin signs
 *   in once more.
 * - Signed out in another tab, or the stored sign-in removed: this tab signs
 *   out too.
 * - Another account signed in on this browser: the page reloads as that
 *   account (the shell sends a non-admin away).
 * - Renewal refused (signed out elsewhere, password reset, no longer an
 *   admin): sign out. Server out of reach: keep the current token and try
 *   again later, less often each time.
 *
 * @param {string} accountId the signed-in admin, from sessionAccountId()
 */
export function useAdminSessionKeeper(accountId) {
  useEffect(() => {
    if (!accountId) return undefined;
    let stopped = false;
    let failures = 0;
    let retryAt = 0;

    const check = async () => {
      if (stopped) return;
      try {
        const current = getAdminSession();
        if (!current) {
          stopped = true;
          endAdminSession('signed_out');
          return;
        }
        if (sessionAccountId(current) !== accountId) {
          stopped = true;
          window.location.reload();
          return;
        }

        if (!current.renewable) return;
        const dueAt = Math.min(
          sessionRenewAt(current) ?? Infinity,
          typeof current.received_at === 'number' ? current.received_at + RECHECK_EVERY_MS : Infinity,
        );
        if (Date.now() < dueAt || Date.now() < retryAt) return;

        const result = await renewStoredSession(current.token);
        if (stopped) return;
        if (result.ok) {
          failures = 0;
          retryAt = 0;
        } else if (result.final) {
          stopped = true;
          endAdminSession(result.reason);
        } else {
          failures += 1;
          retryAt = Date.now() + Math.min(CHECK_EVERY_MS * 2 ** failures, MAX_RETRY_DELAY_MS);
        }
      } catch (error) {
        console.error('[admin-session]', error);
      }
    };

    // key is null when another tab cleared all of storage (a sign-out).
    const onStorage = (event) => {
      if (event.key === null || event.key === 'userLogin') check();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') check();
    };
    const onOnline = () => {
      retryAt = 0;
      check();
    };

    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', check);
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisible);
    const timer = setInterval(check, CHECK_EVERY_MS);
    check();

    return () => {
      stopped = true;
      clearInterval(timer);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', check);
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [accountId]);
}
