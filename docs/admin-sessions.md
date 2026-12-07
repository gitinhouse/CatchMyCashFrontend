# Admin sessions

An admin stays signed in to the admin console until they sign out. The
console never shows "Invalid or expired token": a token that runs out is
renewed without the admin noticing. When a sign-in really is over, the
console signs out by itself and the sign-in page says why, then returns the
admin to the page they were on.

## How it works

- `/api/login` returns the same token as always (a JWT, `JWT_EXPIRES_IN`,
  default `1d`), stored in the browser's `localStorage` as `userLogin`.
- For an **Admin** account it also starts a session: a random secret in an
  `httpOnly`, `SameSite=Strict` cookie (`cmc_admin_session`, sent only to
  `/api/auth/session/*`, `Secure` over https). Only the secret's SHA-256 is
  stored, in the `adminsessions` collection. The response says
  `renewable: true`.
- `POST /api/auth/session/refresh` trades the cookie **and** the admin's
  token (expired or not, but signed by this server, for the same account)
  for a fresh token. The account must still exist and still be an Admin.
  Each renewal pushes the session's idle expiry out again.
- `POST /api/auth/session/logout` ends the session and clears the cookie.
  Signing out (in the console or the site header) calls it.

Neither the cookie nor the token is enough on its own: scripts can't read
the cookie, and a token by itself still expires as before.

## In the console

- Renews the token halfway through its life, and at least hourly, so it never
  runs out during work. Also checks when the tab comes back into view or the
  device comes back online.
- A request refused with 401 is renewed and sent again once; admin endpoints
  refuse before doing anything, so even a POST is safe to repeat.
- If the server can't be reached, nothing is signed out: panels say
  "Couldn't reach the server…" and **Try again** / **Refresh** recover.

## When an admin is signed out

| What happened | Where | Sign-in page says |
| --- | --- | --- |
| Signed out in another tab, or the stored sign-in was removed | at once, every tab | You have been signed out |
| Session unused for `ADMIN_SESSION_IDLE_DAYS` (default 30) | next time the console opens | Your session has expired |
| Password reset (ends every session of the account) | within the hour (next renewal) | Your session has expired |
| Account made a User | within the hour (next renewal) | This account does not have admin access |
| Account deleted | within the hour (next renewal) | Your session has expired |
| Token not signed by this server (e.g. `JWT_SECRET` changed) | next request | Your sign-in is no longer valid |
| Another account signed in on the same browser | at once | the console reloads as that account, or leaves if it is not an admin |

## Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `ADMIN_SESSION_IDLE_DAYS` | `30` | Days a signed-in browser may go unused before it must sign in again (max 365). |
| `JWT_EXPIRES_IN` | `1d` | Lifetime of each token (unchanged; renewal makes it invisible to admins). |

## Rolling it out

- No migration. Mongoose creates the `adminsessions` collection and its
  indexes. Expired sessions are deleted by MongoDB (TTL index on
  `expires_at`).
- Admins already signed in when this ships have no session cookie yet. Their
  current token works until it expires, then they sign in once more (with a
  clear notice, no error panels). From then on they stay signed in.
- A token stays valid until it expires (at most `JWT_EXPIRES_IN`), even
  after the console signs out. Shortening `JWT_EXPIRES_IN` narrows that
  window for everyone, and admins would not notice.
