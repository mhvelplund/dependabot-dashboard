# Sign-in and administration

Read this when: you change sign-in, sessions, roles, the Admin page or credential storage. Covers: `src/worker/auth`,
`src/worker/db/users.ts`, `src/worker/db/apps.ts`, `src/worker/db/settings.ts`, `src/worker/router.ts`,
`src/worker/pages/admin.ts`, `src/worker/pages/admin-actions.ts`, `src/shared/crypto.ts`, `src/shared/pem.ts`

## Access rules

- The deployed Worker (`src/worker/index.ts`) redirects plain HTTP to HTTPS before anything else, and pages send
  `Strict-Transport-Security`.
- Every route in `router.ts` is declared `public`, `viewer`, `user` or `admin`; the router applies the guard, handlers
  never do it themselves. `PRIVATE_ROUTES` is exported so a test can prove that none is open while public access is off.
- Requests other than GET/HEAD must carry an `Origin` equal to the request's own, checked before any database access.
- Anonymous visitors are redirected to `/login?next=<path>`, except on `viewer` routes while public access is on.
  `next` is accepted only as a local path (`safeNextPath`).
- Members get the "You don't have access to Admin" page (403) on admin routes.

## GitHub sign-in

`auth/oauth.ts`: authorization code flow with `state` and PKCE against a GitHub **OAuth App that requests no scopes**.
The token is used once to read the account's id and login, then dropped. The pending state lives in the `__Host-oauth`
cookie (10 minutes). A destination too long for a cookie falls back to its page without filters. Sign-in is off unless
`SESSION_SECRET`, `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` are set.

## Sessions

`__Host-session` is `payload.signature` (HMAC-SHA256 with `SESSION_SECRET`, at least 32 characters), valid 7 days. It
holds only the GitHub account id. The user and role are read from D1 on every request, so removal and demotion take
effect at once.

## Users

- The allowlist is the `users` table. Logins compare case-insensitively.
- The numeric GitHub id is bound at first sign-in. After that the id decides: renames keep access, and someone who
  registers a freed username gets none.
- `BOOTSTRAP_ADMIN` becomes admin at sign-in only while no admin exists.
- `setRole` and `removeUser` are single SQL statements that require the actor to be an admin and not the target, so at
  least one admin always remains.

## Admin page

Posts answer `303 /admin?msg=<code>`; the texts live in `MESSAGES` (`pages/admin.ts`). Nothing from the request is
echoed.

## Public access

A switch on the Admin page (`POST /admin/public-mode`, `settings.public_mode`), **off by default**. The page warns
that GitHub itself does not show these alerts to the public, and says when no public data has been written yet.

While it is on, whoever has no valid session (signed out, expired, or removed from the list) may use the `viewer`
routes: the tables in `PUBLIC_TABLES` (`columns.ts`), which are the Overview and Dependabot. Everything else still
requires sign-in. Nobody sees more than a member does.

Keeping private data out of a visitor's page:

- Only the session and the switch decide which copy is read (`getSyncState(db, audience)`). Nothing in a request can.
- A visitor reads only the [public copy](data-model.md), which holds public repositories and Dependabot alerts. Rows,
  totals, owners and filter values all come from it. If it does not belong to the current snapshot, the page says there
  is no data; it never falls back to the full data.
- The public table specs drop the other count columns, so sorting or filtering on them is ignored.
- A repository made private on GitHub stays visible **until the next sync**. Sync, or switch public access off, to hide
  it sooner.

Visitor traffic counts against the free-tier quotas; there is no rate limit.

## GitHub App credentials

One private GitHub App per account. The form takes exactly an App ID and a private key; saving a known App ID replaces
its key, and a blank key keeps the saved one.

- The key is checked (`normalizePrivateKey`: unencrypted RSA PEM; CRLF and stray whitespace are cleaned), encrypted with
  AES-256-GCM under `CREDENTIALS_KEY`, bound to the app id, and stored in `github_apps`.
- The Worker never decrypts it, never selects the key columns for display, and never logs request bodies. Only the sync
  job decrypts.
- `account_login` and the sync result are written by the sync job. Removing an App removes its alerts at the next sync.
- Changing `CREDENTIALS_KEY` makes saved keys unreadable: paste them again.
