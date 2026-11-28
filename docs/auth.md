# Sign-in and administration

Read this when: you change sign-in, sessions, roles, the Admin page or credential storage.
Covers: `src/worker/auth`, `src/worker/db/users.ts`, `src/worker/router.ts`

## Access rules

- Every route in `router.ts` is declared `public`, `user` or `admin`; the router applies the guard, handlers never do
  it themselves. `PRIVATE_ROUTES` is exported so a test can prove that none is open.
- Requests other than GET/HEAD must carry an `Origin` equal to the request's own, checked before any database access.
- Anonymous visitors are redirected to `/login?next=<path>`. `next` is accepted only as a local path
  (`safeNextPath`).
- Members get the "You don't have access to Admin" page (403) on admin routes.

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
