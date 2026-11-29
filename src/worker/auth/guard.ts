import type { Deps, Env } from '../env.ts';
import { getPublicMode } from '../db/settings.ts';
import { findByGithubId, type User } from '../db/users.ts';
import { pageResponse } from '../pages/html.ts';
import { deniedPage } from '../pages/signin.ts';
import { parseCookies } from './cookies.ts';
import { SESSION_COOKIE, verifySession } from './session.ts';

/** True only when the request carries an `Origin` header equal to its own origin. */
export function isSameOrigin(request: Request): boolean {
  return request.headers.get('origin') === new URL(request.url).origin;
}

/** A path on this site to return to after sign-in; anything else becomes `/`. */
export function safeNextPath(next: string | null): string {
  // No control characters or backslashes: browsers strip or rewrite them, which could turn a path into another host.
  const local = next !== null && next.startsWith('/') && !next.startsWith('//') && next.length <= 8192;
  return local && [...next].every((c) => c >= ' ' && c !== '\x7f' && c !== '\\') ? next : '/';
}

export function redirect(location: string, status = 302, cookies: string[] = []): Response {
  const headers = new Headers({ location, 'cache-control': 'no-store' });
  for (const cookie of cookies) headers.append('set-cookie', cookie);
  return new Response(null, { status, headers });
}

/** The signed-in, still allowlisted user, or null. */
async function findUser(request: Request, env: Env, deps: Deps): Promise<User | null> {
  const token = parseCookies(request.headers.get('cookie'))[SESSION_COOKIE];
  const nowSec = Math.floor(deps.now().getTime() / 1000);
  const session = token ? await verifySession(token, env.SESSION_SECRET, nowSec) : null;
  return session ? findByGithubId(env.DB, session.githubId) : null;
}

function toSignIn(request: Request): Response {
  if (request.method !== 'GET' && request.method !== 'HEAD') return redirect('/login');
  const { pathname, search } = new URL(request.url);
  return redirect(`/login?next=${encodeURIComponent(pathname + search)}`);
}

/** The signed-in user, or a redirect to sign-in. */
export async function requireUser(request: Request, env: Env, deps: Deps): Promise<User | Response> {
  return (await findUser(request, env, deps)) ?? toSignIn(request);
}

/**
 * For the pages public access opens: the signed-in user, or null for a visitor while public access is on, or a redirect
 * to sign-in. A null user must only ever be shown the public copy.
 */
export async function requireViewer(request: Request, env: Env, deps: Deps): Promise<User | null | Response> {
  const user = await findUser(request, env, deps);
  if (user) return user;
  return (await getPublicMode(env.DB)) ? null : toSignIn(request);
}

export async function requireAdmin(request: Request, env: Env, deps: Deps): Promise<User | Response> {
  const user = await requireUser(request, env, deps);
  if (user instanceof Response || user.role === 'admin') return user;
  return pageResponse(deniedPage(user), 403);
}
