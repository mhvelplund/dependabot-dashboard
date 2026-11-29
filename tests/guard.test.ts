import { test } from 'node:test';
import assert from 'node:assert/strict';
import { safeNextPath } from '../src/worker/auth/guard.ts';
import { html, safeGitHubUrl } from '../src/worker/pages/html.ts';
import { PRIVATE_ROUTES } from '../src/worker/router.ts';
import { testApp } from './helpers/app.ts';

const concrete = (pattern: string) => pattern.replace(':id', '1').replace(':login', 'member1');

test('the route list covers every page and action', () => {
  const routes = PRIVATE_ROUTES.map((r) => `${r.method} ${r.pattern} ${r.access}`);
  // `viewer` routes are the ones public access opens to visitors.
  const tables = { '/': 'viewer', '/dependabot': 'viewer', '/advisories': 'user', '/code-scanning': 'user', '/secret-scanning': 'user' };
  for (const [path, access] of Object.entries(tables)) {
    assert.ok(routes.includes(`GET ${path} ${access}`), path);
    assert.ok(routes.includes(`POST ${path} ${access}`), path);
  }
  for (const route of [
    'GET /admin',
    'POST /admin/apps',
    'POST /admin/apps/:id/remove',
    'POST /admin/users',
    'POST /admin/users/:login/role',
    'POST /admin/users/:login/remove',
    'POST /admin/public-mode',
    'POST /sync',
    'GET /sync',
    'GET /sync/status',
  ]) {
    assert.ok(routes.includes(`${route} admin`), route);
  }
});

test('every private route rejects anonymous visitors', async () => {
  const app = await testApp();
  for (const route of PRIVATE_ROUTES) {
    const path = concrete(route.pattern);
    const response = route.method === 'GET' ? await app.get(path) : await app.post(path);
    assert.equal(response.status, 302, `${route.method} ${path}`);
    assert.match(response.headers.get('location')!, /^\/login/);
  }
});

test('the redirect remembers where you were going, query included', async () => {
  const app = await testApp();
  const response = await app.get('/dependabot?severity=high&sort=cvss');
  assert.equal(response.headers.get('location'), `/login?next=${encodeURIComponent('/dependabot?severity=high&sort=cvss')}`);
});

test('forged or expired cookies are anonymous', async () => {
  const app = await testApp();
  const response = await app.get('/', { headers: { cookie: '__Host-session=abc.def' } });
  assert.equal(response.status, 302);
});

test('members reach tables but not admin routes', async () => {
  const app = await testApp();
  for (const route of PRIVATE_ROUTES) {
    const path = concrete(route.pattern);
    const response =
      route.method === 'GET' ? await app.get(path, { as: 'member' }) : await app.post(path, {}, { as: 'member' });
    if (route.access === 'admin') assert.equal(response.status, 403, `${route.method} ${path}`);
    else assert.ok(response.status < 400, `${route.method} ${path} → ${response.status}`);
  }
});

test('a removed user loses access at once', async () => {
  const app = await testApp();
  assert.equal((await app.get('/', { as: 'member' })).status, 200);
  await app.db.sql.query("DELETE FROM users WHERE login = 'member1'");
  assert.equal((await app.get('/', { as: 'member' })).status, 302);
});

test('cross-origin and origin-less POSTs are refused', async () => {
  const app = await testApp();
  for (const origin of ['https://evil.example', null]) {
    for (const route of PRIVATE_ROUTES.filter((r) => r.method === 'POST')) {
      const response = await app.post(concrete(route.pattern), {}, { as: 'admin', origin });
      assert.equal(response.status, 403, `${route.pattern} from ${origin}`);
    }
  }
});

test('safeNextPath only allows local paths', () => {
  assert.equal(safeNextPath('/dependabot?severity=high'), '/dependabot?severity=high');
  for (const next of [null, '', '//evil.example', '/\\evil.example', 'https://x', 'dependabot', '/a\nb', '/a\tb', '/ok\\..']) {
    assert.equal(safeNextPath(next), '/', JSON.stringify(next));
  }
});

test('health is public', async () => {
  const app = await testApp();
  const response = await app.get('/api/health');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: 'ok' });
});

test('unknown paths are 404 and wrong methods 405', async () => {
  const app = await testApp();
  assert.equal((await app.get('/nope', { as: 'admin' })).status, 404);
  assert.equal((await app.get('/admin/users', { as: 'admin' })).status, 405);
});

test('pages carry a strict content policy and are never cached', async () => {
  const app = await testApp();
  for (const response of [await app.get('/', { as: 'admin' }), await app.get('/login'), await app.get('/dependabot')]) {
    assert.match(response.headers.get('cache-control')!, /no-store/);
  }
  const page = await app.get('/', { as: 'admin' });
  assert.equal(page.headers.get('cache-control'), 'private, no-store');
  const policy = page.headers.get('content-security-policy')!;
  assert.match(policy, /default-src 'self'/);
  assert.match(policy, /frame-ancestors 'none'/);
  assert.doesNotMatch(policy, /unsafe/);
});

test('html escapes values, joins arrays and drops empty ones', () => {
  const hostile = `<script>"&'`;
  assert.equal(
    html`<p title="${hostile}">${[html`<b>${1}</b>`, hostile]}${null}${false}${undefined}</p>`.value,
    '<p title="&lt;script&gt;&quot;&amp;&#39;"><b>1</b>&lt;script&gt;&quot;&amp;&#39;</p>',
  );
});

test('only GitHub links are linked', () => {
  assert.equal(safeGitHubUrl('https://github.com/a/b'), 'https://github.com/a/b');
  for (const url of ['javascript:alert(1)', 'https://github.com.evil.example/', 'http://github.com/a', '//github.com/a']) {
    assert.equal(safeGitHubUrl(url), '#', url);
  }
});
