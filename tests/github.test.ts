import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createVerify } from 'node:crypto';
import { appJwt, createClient, GitHubError, ownerInstallation } from '../src/sync/github.ts';
import { failure, fakeNet, NOW, withNext } from './helpers/github.ts';
import { rsaKeys } from './helpers/keys.ts';

const { privateKey, publicKey } = rsaKeys();
const API = 'https://api.github.com';
const decode = (part: string) => JSON.parse(Buffer.from(part, 'base64url').toString()) as Record<string, unknown>;

test('the App JWT is signed with the key and short-lived', () => {
  const [header, payload, signature] = appJwt(123, privateKey, NOW).split('.');
  assert.deepEqual(decode(header!), { alg: 'RS256', typ: 'JWT' });
  const seconds = Math.floor(NOW.getTime() / 1000);
  assert.deepEqual(decode(payload!), { iat: seconds - 60, exp: seconds + 540, iss: '123' });
  const verifier = createVerify('RSA-SHA256').update(`${header}.${payload}`);
  assert.ok(verifier.verify(publicKey, signature!, 'base64url'));
});

test('requests identify themselves', async () => {
  const { net, calls } = fakeNet(() => Response.json({ ok: true }));
  assert.deepEqual(await createClient('tok', net).get('/rate_limit'), { ok: true });
  const { headers, url } = calls[0]!;
  assert.equal(url.href, `${API}/rate_limit`);
  assert.equal(headers.get('authorization'), 'Bearer tok');
  assert.equal(headers.get('user-agent'), 'security-dashboard');
  assert.equal(headers.get('accept'), 'application/vnd.github+json');
  assert.match(headers.get('x-github-api-version')!, /^\d{4}-\d{2}-\d{2}$/);
});

test('paginate follows Link rel=next through every page', async () => {
  const pages = (wrap: (items: number[]) => unknown) =>
    fakeNet((_call, i) => withNext(wrap([i * 2, i * 2 + 1]), i < 2 ? `${API}/things?page=${i + 2}` : undefined));
  const plain = pages((items) => items);
  assert.deepEqual(await createClient('t', plain.net).paginate('/things'), [0, 1, 2, 3, 4, 5]);
  assert.equal(plain.calls[2]!.url.search, '?page=3');
  const wrapped = pages((items) => ({ total_count: 6, repositories: items }));
  assert.deepEqual(await createClient('t', wrapped.net).paginate('/things', 'repositories'), [0, 1, 2, 3, 4, 5]);
});

test('refuses a next link outside api.github.com', async () => {
  const { net, calls } = fakeNet(() => withNext([1], 'https://evil.example/steal'));
  await assert.rejects(createClient('t', net).paginate('/things'), GitHubError);
  assert.equal(calls.length, 1);
});

test('waits as told on a rate limit, then retries', async () => {
  const after = fakeNet((_c, i) =>
    i === 0 ? failure(429, 'slow down', { 'retry-after': '7' }) : Response.json([1]),
  );
  assert.deepEqual(await createClient('t', after.net).get('/x'), [1]);
  assert.deepEqual(after.waits, [7000]);

  const reset = String(Math.floor(NOW.getTime() / 1000) + 30);
  const exhausted = fakeNet((_c, i) =>
    i === 0
      ? failure(403, 'API rate limit exceeded', { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset })
      : Response.json([2]),
  );
  assert.deepEqual(await createClient('t', exhausted.net).get('/x'), [2]);
  assert.deepEqual(exhausted.waits, [31000]);

  const secondary = fakeNet((_c, i) =>
    i === 0 ? failure(403, 'You have exceeded a secondary rate limit') : Response.json([3]),
  );
  assert.deepEqual(await createClient('t', secondary.net).get('/x'), [3]);
  assert.deepEqual(secondary.waits, [60000]);
});

test('gives up on a rate limit that persists or lasts too long', async () => {
  const persistent = fakeNet(() => failure(429, 'slow down', { 'retry-after': '1' }));
  await assert.rejects(createClient('t', persistent.net).get('/x'), { status: 429 });
  assert.equal(persistent.calls.length, 4);
  const long = fakeNet(() => failure(429, 'slow down', { 'retry-after': '7200' }));
  await assert.rejects(createClient('t', long.net).get('/x'), { status: 429 });
  assert.deepEqual(long.waits, []);
});

test('retries server and network errors three times', async () => {
  const broken = fakeNet(() => failure(502, 'bad gateway'));
  await assert.rejects(createClient('t', broken.net).get('/x'), { status: 502 });
  assert.equal(broken.calls.length, 4);
  assert.deepEqual(broken.waits, [1000, 2000, 4000]);
  const offline = fakeNet(() => {
    throw new Error('connect ECONNRESET https://api.github.com/repos/secret/name');
  });
  await assert.rejects(createClient('t', offline.net).get('/x'), (error: GitHubError) => {
    assert.equal(error.status, 0);
    assert.doesNotMatch(error.message, /secret\/name/);
    return true;
  });
  assert.equal(offline.calls.length, 4);
});

test('does not retry other failures and keeps GitHub\'s explanation', async () => {
  const { net, calls } = fakeNet(() => failure(403, 'Resource not accessible by integration', { 'x-ratelimit-remaining': '4999' }));
  await assert.rejects(createClient('t', net).get('/x'), (error: GitHubError) => {
    assert.ok(error instanceof GitHubError);
    assert.equal(error.status, 403);
    assert.equal(error.detail, 'Resource not accessible by integration');
    return true;
  });
  assert.equal(calls.length, 1);
});

test('graphql returns data and turns errors into GitHubError', async () => {
  const ok = fakeNet(() => Response.json({ data: { n: 1 } }));
  assert.deepEqual(await createClient('t', ok.net).graphql('query($a: Int) { n }', { a: 1 }), { n: 1 });
  assert.equal(ok.calls[0]!.url.pathname, '/graphql');
  assert.deepEqual(JSON.parse(ok.calls[0]!.body), { query: 'query($a: Int) { n }', variables: { a: 1 } });

  const bad = fakeNet(() => Response.json({ data: { n: null }, errors: [{ type: 'FORBIDDEN', message: 'nope' }] }));
  await assert.rejects(createClient('t', bad.net).graphql('{ n }', {}), { status: 200, detail: 'nope' });

  const limited = fakeNet((_c, i) =>
    i === 0
      ? Response.json({ errors: [{ type: 'RATE_LIMITED', message: 'limit' }] }, { headers: { 'retry-after': '3' } })
      : Response.json({ data: { n: 2 } }),
  );
  assert.deepEqual(await createClient('t', limited.net).graphql('{ n }', {}), { n: 2 });
  assert.deepEqual(limited.waits, [3000]);
});

const app = (installations: unknown[], secondPage?: unknown[]) =>
  fakeNet(({ url, method }) => {
    if (url.pathname === '/app') return Response.json({ id: 123, owner: { id: 10, login: 'sample-org' } });
    if (url.pathname === '/app/installations') {
      if (url.searchParams.get('page') === '2') return Response.json(secondPage);
      return withNext(installations, secondPage ? `${API}/app/installations?per_page=100&page=2` : undefined);
    }
    if (method === 'POST') return Response.json({ token: `token-for-${url.pathname.split('/')[3]}` }, { status: 201 });
    throw new Error(url.pathname);
  });
const stranger = { id: 1, account: { id: 66, login: 'stranger' }, suspended_at: null };
const owned = { id: 2, account: { id: 10, login: 'sample-org' }, suspended_at: null };

test('only the owner account installation is used', async () => {
  const { net, calls } = app([stranger], [owned]);
  assert.deepEqual(await ownerInstallation(123, privateKey, net), {
    installationId: 2,
    account: 'sample-org',
    token: 'token-for-2',
  });
  const minted = calls.filter((c) => c.method === 'POST').map((c) => c.url.pathname);
  assert.deepEqual(minted, ['/app/installations/2/access_tokens']);
  assert.match(calls[0]!.headers.get('authorization')!, /^Bearer ey[\w-]+\.[\w-]+\.[\w-]+$/);
});

test('an app installed only elsewhere, or suspended, is an error', async () => {
  const elsewhere = app([stranger]);
  await assert.rejects(ownerInstallation(123, privateKey, elsewhere.net), /not installed on its owner account/);
  assert.ok(elsewhere.calls.every((c) => c.method === 'GET'));
  const suspended = app([{ ...owned, suspended_at: '2026-11-01T00:00:00Z' }]);
  await assert.rejects(ownerInstallation(123, privateKey, suspended.net), /suspended/);
});
