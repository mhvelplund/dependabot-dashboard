import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { findByGithubId } from '../src/worker/db/users.ts';
import { ORIGIN, testApp } from './helpers/app.ts';

const TOKEN = 'gho_SENTINELTOKEN';

function github(options: { login?: string; id?: number; tokenError?: boolean; userStatus?: number } = {}) {
  const calls: Array<{ url: string; method: string; headers: Headers; body: string }> = [];
  const fake: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    calls.push({ url: request.url, method: request.method, headers: request.headers, body: await request.text() });
    if (request.url === 'https://github.com/login/oauth/access_token') {
      return Response.json(options.tokenError ? { error: 'bad_verification_code' } : { access_token: TOKEN });
    }
    if (request.url === 'https://api.github.com/user') {
      return Response.json({ id: options.id ?? 99, login: options.login ?? 'newcomer' }, { status: options.userStatus ?? 200 });
    }
    throw new Error(`unexpected ${request.url}`);
  };
  return { calls, fake };
}

const cookies = (response: Response) => response.headers.getSetCookie();
const cleared = (response: Response) =>
  cookies(response).some((c) => c.startsWith('__Host-oauth=;') && c.includes('Max-Age=0'));
const hasSession = (response: Response) => cookies(response).some((c) => /^__Host-session=[^;]+/.test(c));

/** Runs GET /auth/login and returns what the browser would bring to the callback. */
async function begin(app: Awaited<ReturnType<typeof testApp>>, next?: string) {
  const response = await app.get(`/auth/login${next ? `?next=${encodeURIComponent(next)}` : ''}`);
  assert.equal(response.status, 302);
  const target = new URL(response.headers.get('location')!);
  const cookie = cookies(response)[0]!;
  return { response, target, cookie: cookie.split(';')[0]!, setCookie: cookie, state: target.searchParams.get('state')! };
}

const callback = (app: Awaited<ReturnType<typeof testApp>>, query: string, cookie: string) =>
  app.get(`/auth/callback?${query}`, { headers: { cookie } });

test('the sign-in page links to GitHub sign-in and keeps the destination', async () => {
  const app = await testApp();
  const body = await (await app.get('/login?next=%2Fdependabot%3Fseverity%3Dhigh')).text();
  assert.match(body, /href="\/auth\/login\?next=%2Fdependabot%3Fseverity%3Dhigh"[^>]*>Sign in with GitHub/);
  const hostile = await (await app.get('/login?next=https://evil.example')).text();
  assert.match(hostile, /href="\/auth\/login\?next=%2F"/);
});

test('login redirects to GitHub with state and PKCE and asks for no scopes', async () => {
  const app = await testApp();
  const { target, setCookie, state, cookie } = await begin(app);
  assert.equal(target.origin + target.pathname, 'https://github.com/login/oauth/authorize');
  assert.equal(target.searchParams.get('client_id'), 'client-id');
  assert.equal(target.searchParams.get('redirect_uri'), `${ORIGIN}/auth/callback`);
  assert.equal(target.searchParams.get('code_challenge_method'), 'S256');
  assert.ok(target.searchParams.get('code_challenge'));
  assert.ok(state.length > 30);
  assert.equal(target.searchParams.has('scope'), false);
  assert.match(setCookie, /^__Host-oauth=[\w-]+; Max-Age=600; Path=\/; HttpOnly; Secure; SameSite=Lax$/);
  assert.ok(!cookie.includes('client-secret'));
});

test('callback signs in an allowed user and returns to the destination', async () => {
  const { calls, fake } = github({ login: 'member1', id: 2 });
  const app = await testApp({ fetch: fake });
  const flow = await begin(app, '/dependabot?severity=high');
  const response = await callback(app, `code=abc&state=${flow.state}`, flow.cookie);
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('location'), '/dependabot?severity=high');
  assert.ok(hasSession(response));
  assert.ok(cleared(response));
  assert.ok(!`${cookies(response).join()}${await response.text()}`.includes(TOKEN));

  const [exchange, who] = calls;
  const sent = new URLSearchParams(exchange!.body);
  assert.equal(sent.get('code'), 'abc');
  assert.equal(sent.get('client_secret'), 'client-secret');
  assert.equal(
    createHash('sha256').update(sent.get('code_verifier')!).digest('base64url'),
    flow.target.searchParams.get('code_challenge'),
  );
  assert.equal(exchange!.headers.get('accept'), 'application/json');
  assert.equal(who!.headers.get('authorization'), `Bearer ${TOKEN}`);
  assert.equal(who!.headers.get('user-agent'), 'security-dashboard');

  const session = cookies(response).find((c) => c.startsWith('__Host-session='))!.split(';')[0]!;
  assert.equal((await app.get('/', { headers: { cookie: session } })).status, 200);
});

test('the bootstrap admin can sign in to a new deployment', async () => {
  const { fake } = github({ login: 'Founder', id: 500 });
  const app = await testApp({ fetch: fake, env: { BOOTSTRAP_ADMIN: 'founder' } });
  await app.db.sql.query('DELETE FROM users');
  const flow = await begin(app);
  const response = await callback(app, `code=abc&state=${flow.state}`, flow.cookie);
  assert.equal(response.headers.get('location'), '/');
  assert.equal((await findByGithubId(app.env.DB, 500))?.role, 'admin');
});

test('someone not on the allowlist gets a 403 naming them and no session', async () => {
  const { fake } = github({ login: 'stranger<x>' });
  const app = await testApp({ fetch: fake });
  const flow = await begin(app);
  const response = await callback(app, `code=abc&state=${flow.state}`, flow.cookie);
  assert.equal(response.status, 403);
  const body = await response.text();
  assert.ok(body.includes('stranger&lt;x&gt;'));
  assert.ok(body.includes('not on the allowlist'));
  assert.ok(!hasSession(response));
  assert.ok(cleared(response));
});

test('a bad state, missing code or missing cookie never reaches GitHub', async () => {
  const app = await testApp();
  const flow = await begin(app);
  for (const [query, cookie] of [
    [`code=abc&state=wrong`, flow.cookie],
    [`state=${flow.state}`, flow.cookie],
    [`code=abc&state=${flow.state}`, ''],
    [`code=abc&state=${flow.state}`, '__Host-oauth=not-json'],
    ['error=access_denied', flow.cookie],
  ]) {
    const response = await callback(app, query!, cookie!);
    assert.equal(response.status, 400, query);
    assert.ok((await response.text()).includes('Sign-in failed'));
    assert.ok(cleared(response));
    assert.ok(!hasSession(response));
  }
});

test('GitHub errors end on the error page', async () => {
  for (const options of [{ tokenError: true }, { userStatus: 500 }]) {
    const app = await testApp({ fetch: github(options).fake });
    const flow = await begin(app);
    const response = await callback(app, `code=abc&state=${flow.state}`, flow.cookie);
    assert.equal(response.status, 400);
    assert.ok(cleared(response));
    assert.ok(!hasSession(response));
  }
});

test('sign-in is off without a usable session secret or OAuth credentials', async () => {
  for (const env of [{ SESSION_SECRET: 'short' }, { GITHUB_CLIENT_ID: '' }, { GITHUB_CLIENT_SECRET: '' }]) {
    const app = await testApp({ env });
    const start = await app.get('/auth/login');
    assert.equal(start.status, 500);
    assert.ok((await start.text()).includes('Sign-in is not configured'));
    const back = await app.get('/auth/callback?code=a&state=b');
    assert.equal(back.status, 400);
  }
});

test('a destination too long for a cookie falls back to its page', async () => {
  const { fake } = github({ login: 'member1', id: 2 });
  const app = await testApp({ fetch: fake });
  const flow = await begin(app, `/dependabot?title=${'x'.repeat(5000)}`);
  assert.ok(flow.setCookie.length < 4096);
  const response = await callback(app, `code=abc&state=${flow.state}`, flow.cookie);
  assert.equal(response.headers.get('location'), '/dependabot');
});

test('logout clears the session cookie and refuses other origins', async () => {
  const app = await testApp();
  const response = await app.post('/auth/logout', {}, { as: 'member' });
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), '/login');
  assert.ok(cookies(response).some((c) => c.startsWith('__Host-session=;') && c.includes('Max-Age=0')));
  const foreign = await app.post('/auth/logout', {}, { as: 'member', origin: 'https://evil.example' });
  assert.equal(foreign.status, 403);
  assert.equal(cookies(foreign).length, 0);
});
