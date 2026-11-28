/**
 * Sign-in with a GitHub OAuth App that asks for no scopes. The access token is used once, to learn who signed in, and
 * then dropped.
 */
import { base64urlDecode, base64urlEncode } from '../../shared/base64.ts';
import { signInUser } from '../db/users.ts';
import type { Deps, Env } from '../env.ts';
import { pageResponse } from '../pages/html.ts';
import { loginPage, notAllowedPage, signInErrorPage } from '../pages/signin.ts';
import { parseCookies, serializeCookie } from './cookies.ts';
import { redirect, safeNextPath } from './guard.ts';
import { codeChallengeS256, constantTimeEqual, randomToken } from './pkce.ts';
import { isUsableSessionSecret, SESSION_COOKIE, SESSION_TTL_SECONDS, signSession } from './session.ts';

/** `__Host-` cookies must use Path=/. It carries the state, PKCE verifier and destination, never identity. */
const OAUTH_COOKIE = '__Host-oauth';
const OAUTH_TTL_SECONDS = 600;
/** Browsers drop cookies over about 4 KB. */
const MAX_NEXT_LENGTH = 2000;
const USER_AGENT = 'security-dashboard';

interface Pending {
  state: string;
  verifier: string;
  next: string;
}

const isConfigured = (env: Env): boolean =>
  Boolean(isUsableSessionSecret(env.SESSION_SECRET) && env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET);

const callbackUrl = (url: URL): string => `${url.origin}/auth/callback`;

const clearPending = (): string => serializeCookie(OAUTH_COOKIE, '', { maxAge: 0, path: '/' });

function readPending(request: Request): Pending | null {
  const bytes = base64urlDecode(parseCookies(request.headers.get('cookie'))[OAUTH_COOKIE] ?? '');
  if (!bytes) return null;
  try {
    const { state, verifier, next } = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
    if (typeof state !== 'string' || typeof verifier !== 'string' || typeof next !== 'string') return null;
    return state && verifier ? { state, verifier, next } : null;
  } catch {
    return null;
  }
}

async function start(url: URL, env: Env): Promise<Response> {
  if (!isConfigured(env)) return pageResponse(signInErrorPage('Sign-in is not configured.'), 500);
  let next = safeNextPath(url.searchParams.get('next'));
  // Keep the page and drop the filters rather than lose the destination.
  if (encodeURIComponent(next).length > MAX_NEXT_LENGTH) next = new URL(next, url).pathname;
  const pending: Pending = { state: randomToken(), verifier: randomToken(), next };

  const authorize = new URL('https://github.com/login/oauth/authorize');
  authorize.search = new URLSearchParams({
    client_id: env.GITHUB_CLIENT_ID,
    redirect_uri: callbackUrl(url),
    state: pending.state,
    code_challenge: await codeChallengeS256(pending.verifier),
    code_challenge_method: 'S256',
    allow_signup: 'false',
  }).toString();
  const value = base64urlEncode(new TextEncoder().encode(JSON.stringify(pending)));
  const cookie = serializeCookie(OAUTH_COOKIE, value, { maxAge: OAUTH_TTL_SECONDS, path: '/' });
  return redirect(authorize.toString(), 302, [cookie]);
}

/** The GitHub account behind an authorization code, or null if GitHub does not confirm it. */
async function identify(
  url: URL,
  env: Env,
  code: string,
  verifier: string,
  deps: Deps,
): Promise<{ id: number; login: string } | null> {
  const exchange = await deps.fetch('https://github.com/login/oauth/access_token', {
    method: 'POST',
    headers: { accept: 'application/json', 'user-agent': USER_AGENT },
    body: new URLSearchParams({
      client_id: env.GITHUB_CLIENT_ID,
      client_secret: env.GITHUB_CLIENT_SECRET,
      code,
      redirect_uri: callbackUrl(url),
      code_verifier: verifier,
    }),
  });
  if (!exchange.ok) return null;
  const { access_token: token } = (await exchange.json()) as { access_token?: unknown };
  if (typeof token !== 'string' || !token) return null;

  const response = await deps.fetch('https://api.github.com/user', {
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': USER_AGENT },
  });
  if (!response.ok) return null;
  const { id, login } = (await response.json()) as { id?: unknown; login?: unknown };
  if (!Number.isSafeInteger(id) || typeof login !== 'string' || !login) return null;
  return { id: id as number, login };
}

async function finish(request: Request, url: URL, env: Env, deps: Deps): Promise<Response> {
  const failed = () =>
    pageResponse(signInErrorPage('Please try again.'), 400, { 'set-cookie': clearPending() });

  const pending = readPending(request);
  const state = url.searchParams.get('state') ?? '';
  const code = url.searchParams.get('code') ?? '';
  if (!isConfigured(env) || !pending || !code || !constantTimeEqual(state, pending.state)) return failed();

  try {
    const identity = await identify(url, env, code, pending.verifier, deps);
    if (!identity) return failed();
    const user = await signInUser(env.DB, identity, env.BOOTSTRAP_ADMIN, deps.now());
    if (!user) return pageResponse(notAllowedPage(identity.login), 403, { 'set-cookie': clearPending() });

    const exp = Math.floor(deps.now().getTime() / 1000) + SESSION_TTL_SECONDS;
    const token = await signSession({ githubId: identity.id, exp }, env.SESSION_SECRET);
    return redirect(safeNextPath(pending.next), 302, [
      clearPending(),
      serializeCookie(SESSION_COOKIE, token, { maxAge: SESSION_TTL_SECONDS, path: '/' }),
    ]);
  } catch (error) {
    console.error('Sign-in failed:', error instanceof Error ? error.name : 'unknown error');
    return failed();
  }
}

function logout(): Response {
  return redirect('/login', 303, [serializeCookie(SESSION_COOKIE, '', { maxAge: 0, path: '/' })]);
}

/** `GET /login`, `GET /auth/login`, `GET /auth/callback` and `POST /auth/logout`. The router checks method and origin. */
export async function handleAuth(request: Request, env: Env, deps: Deps): Promise<Response> {
  const url = new URL(request.url);
  switch (url.pathname) {
    case '/login':
      return pageResponse(loginPage(safeNextPath(url.searchParams.get('next'))));
    case '/auth/login':
      return start(url, env);
    case '/auth/callback':
      return finish(request, url, env, deps);
    default:
      return logout();
  }
}
