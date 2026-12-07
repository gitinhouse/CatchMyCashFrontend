import { NextResponse } from 'next/server';
import connectToDatabase from '../../../../lib/mongodb';
import UserLogin from '../../../../models/userLogin';
import {
  bearerClaims,
  clearAdminSessionCookie,
  extendAdminSession,
  findAdminSession,
  setAdminSessionCookie,
  signAccessToken,
  signedInUser,
} from '../../../../lib/adminSessions';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };
const ENDED = 'Your session has ended. Please sign in again.';

/**
 * Renew an admin's sign-in: the browser's session cookie, together with the
 * admin's access token (expired or not), is traded for a fresh token.
 *
 * 200  { token, user, renewable }, the same shape as an admin's /api/login.
 * 401/403  the session is over and the console signs the admin out; `code`
 *      says why (token_invalid, session_missing, session_expired,
 *      session_mismatch, account_missing, not_admin).
 * 500  nothing was decided; the session is untouched and a later try may work.
 */
export async function POST(req) {
  const claims = bearerClaims(req);
  if (!claims?.id) {
    return refuse(req, 401, 'token_invalid', 'Your sign-in is no longer valid. Please sign in again.');
  }

  try {
    await connectToDatabase();

    const found = await findAdminSession(req);
    if (!found) return refuse(req, 401, 'session_missing', ENDED, { clearCookie: true });
    const { session, secret } = found;

    if (String(session.login_id) !== String(claims.id)) {
      // The cookie is whichever account signed in on this browser last, so
      // it is left alone for that account.
      return refuse(req, 401, 'session_mismatch', ENDED);
    }

    if (session.expires_at <= new Date()) {
      await session.deleteOne();
      return refuse(req, 401, 'session_expired', 'Your session has expired. Please sign in again.', {
        clearCookie: true,
      });
    }

    const account = await UserLogin.findById(session.login_id);
    if (!account) {
      await session.deleteOne();
      return refuse(req, 401, 'account_missing', ENDED, { clearCookie: true });
    }
    if (account.userType !== 'Admin') {
      await session.deleteOne();
      return refuse(req, 403, 'not_admin', 'This account no longer has admin access.', {
        clearCookie: true,
      });
    }

    // Ended between the checks above and now (signed out in another tab).
    if (!(await extendAdminSession(session))) {
      return refuse(req, 401, 'session_expired', ENDED, { clearCookie: true });
    }

    const res = NextResponse.json(
      { token: signAccessToken(account), user: signedInUser(account), renewable: true },
      { status: 200, headers: NO_STORE },
    );
    setAdminSessionCookie(res, req, secret);
    return res;
  } catch (error) {
    console.error('[auth/session/refresh]', error);
    return NextResponse.json(
      { error: 'Could not renew your sign-in right now. Please try again.', code: 'server_error' },
      { status: 500, headers: NO_STORE },
    );
  }
}

function refuse(req, status, code, message, { clearCookie = false } = {}) {
  const res = NextResponse.json({ error: message, code }, { status, headers: NO_STORE });
  if (clearCookie) clearAdminSessionCookie(res, req);
  return res;
}
