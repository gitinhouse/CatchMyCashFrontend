import { NextResponse } from 'next/server';
import connectToDatabase from '../../../../lib/mongodb';
import {
  bearerClaims,
  clearAdminSessionCookie,
  findAdminSession,
} from '../../../../lib/adminSessions';

export const dynamic = 'force-dynamic';

/**
 * End this browser's admin session on the server when the admin signs out,
 * so the cookie can never renew a token again. Always answers 200: signing
 * out never fails from the admin's side.
 *
 * The bearer token, when sent, names the account signing out. A tab still
 * showing an account that has since been replaced on this browser must not
 * end the new account's session.
 */
export async function POST(req) {
  const res = NextResponse.json({ ok: true }, { status: 200, headers: { 'Cache-Control': 'no-store' } });
  try {
    await connectToDatabase();
    const found = await findAdminSession(req);
    if (found) {
      const claims = bearerClaims(req);
      if (claims?.id && String(claims.id) !== String(found.session.login_id)) return res;
      await found.session.deleteOne();
    }
  } catch (error) {
    // The record expires on its own; the cookie is still cleared below.
    console.error('[auth/session/logout]', error);
  }
  clearAdminSessionCookie(res, req);
  return res;
}
