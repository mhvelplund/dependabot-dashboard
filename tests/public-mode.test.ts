import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { D1Database } from '@cloudflare/workers-types';
import { publicSnapshot, buildSnapshot } from '../src/shared/snapshot.ts';
import { publishSnapshot } from '../src/shared/publish.ts';
import { SESSION_COOKIE, signSession } from '../src/worker/auth/session.ts';
import { setPublicMode } from '../src/worker/db/settings.ts';
import { getSyncState } from '../src/worker/db/snapshot.ts';
import { PRIVATE_ROUTES } from '../src/worker/router.ts';
import { mockupResults } from '../fixtures/mockup.ts';
import { NOW, SESSION_SECRET, testApp } from './helpers/app.ts';

const full = buildSnapshot(mockupResults());

test('each audience reads its own copy of the current snapshot', async () => {
  const app = await testApp();
  const members = await getSyncState(app.env.DB, 'members');
  assert.equal(members.snapshotId, 'test');
  assert.deepEqual(members.summary, full.summary);
  const visitors = await getSyncState(app.env.DB, 'public');
  assert.equal(visitors.snapshotId, 'test:public');
  assert.deepEqual(visitors.summary, publicSnapshot(full).summary);
  assert.equal(visitors.syncedAt, members.syncedAt);
});

test('a missing or outdated public copy is no data, never the full data', async () => {
  const damage = {
    'never written': 'UPDATE sync_state SET public_snapshot_id = NULL, public_summary = NULL',
    // An older sync job switches the snapshot and knows nothing of the public columns.
    'left over from an earlier sync': "UPDATE sync_state SET snapshot_id = 'newer'",
    'pointing at the full snapshot': 'UPDATE sync_state SET public_snapshot_id = snapshot_id',
  };
  for (const [name, sql] of Object.entries(damage)) {
    const app = await testApp();
    await app.db.sql.query(sql);
    const state = await getSyncState(app.env.DB, 'public');
    assert.equal(state.snapshotId, null, name);
    assert.equal(state.summary, null, name);
  }
});

type App = Awaited<ReturnType<typeof testApp>>;

async function openApp(options: Parameters<typeof testApp>[0] = {}): Promise<App> {
  const app = await testApp(options);
  await setPublicMode(app.env.DB, true);
  return app;
}

async function visit(app: App, path: string): Promise<string> {
  const response = await app.get(path);
  assert.equal(response.status, 200, path);
  return response.text();
}

const rowCount = (body: string) => body.split('<tbody>')[1]!.split('</tbody>')[0]!.split('<tr').length - 1;
const links = (body: string) => [...body.matchAll(/<a [^>]*href="([^"]*)"/g)].map((m) => m[1]!);

/** Text that only the private repositories or the members-only alert kinds contain in the mockup data. */
const PRIVATE = [
  'sample-org',
  'payments-api',
  'infra-scripts',
  'example-merge',
  'demo-archive',
  'GHSA-',
  'Placeholder advisory',
  'Placeholder code finding',
  'Sample service token',
  'js/sample-rule',
  'CodeQL',
];

/** No private text may appear, except what the visitor typed into the address themselves. */
function assertNothingPrivate(body: string, request: string): void {
  const typed = decodeURIComponent(request.replaceAll('+', ' ')).toLowerCase();
  for (const text of PRIVATE) {
    if (!typed.includes(text.toLowerCase())) assert.ok(!body.toLowerCase().includes(text.toLowerCase()), `${request} shows ${text}`);
  }
}

const VIEWER_PATHS = ['/', '/dependabot'];

test('a visitor sees the public repositories on the overview', async () => {
  const body = await visit(await openApp(), '/');
  for (const text of [
    'Open Dependabot alerts across 2 public repositories in sample-user.',
    'Showing public repositories only.',
    'Last synced 28 Nov 2026, 06:10 UTC',
    'sample-user/web-frontend',
    'sample-user/map-tool',
    '0 critical · 4 high',
  ]) {
    assert.ok(body.includes(text), text);
  }
  assert.equal(rowCount(body), 2);
  assert.equal(body.split('class="card total"').length - 1, 1);
  assert.deepEqual(
    [...body.matchAll(/aria-label="Sort by ([^"]+)"/g)].map((m) => m[1]),
    ['Repository', 'Visibility', 'Dependabot'],
  );
  assertNothingPrivate(body, '/');
});

test('a visitor sees the public Dependabot alerts', async () => {
  const body = await visit(await openApp(), '/dependabot');
  assert.ok(body.includes('Showing 1–16 of 16'));
  assert.ok(body.includes('Showing public repositories only.'));
  assert.match(body, /<span>Dependabot<\/span><span class="n">16<\/span>/);
  assertNothingPrivate(body, '/dependabot');
});

test('alert descriptions are links only for signed-in users', async () => {
  const app = await openApp();
  const title = 'Regular expression denial of service in sample-parser';
  const alertUrl = 'https://github.com/sample-user/web-frontend/security/dependabot/2';
  const visitor = await visit(app, '/dependabot');
  assert.ok(visitor.includes(`<td class="title">${title}</td>`));
  assert.ok(!links(visitor).some((href) => href.startsWith('https://github.com/')), 'GitHub would answer "not found"');
  assert.ok(visitor.includes('<p>16 open alerts.</p>'));
  // A public repository itself is open to everyone, so the overview still links to it.
  assert.ok(links(await visit(app, '/')).includes('https://github.com/sample-user/web-frontend'));

  const member = await (await app.get('/dependabot', { as: 'member' })).text();
  assert.ok(member.includes(`<a href="${alertUrl}">${title}</a>`));
  assert.ok(member.includes('Each description links to the alert on GitHub.'));
});

test('a visitor gets no admin, sync or members-only links', async () => {
  const app = await openApp();
  for (const path of VIEWER_PATHS) {
    const body = await visit(app, path);
    for (const href of links(body)) {
      assert.doesNotMatch(href, /^\/(admin|sync|advisories|code-scanning|secret-scanning)/, `${path}: ${href}`);
    }
    assert.doesNotMatch(body, /data-sync|Sync now|Sign out|\/auth\/logout/, path);
    assert.doesNotMatch(body, /\sstyle=|<style|<script(?![^>]*\ssrc=)|\son\w+=/, path);
  }
});

test('whoever is not signed in gets a Sign in link where Sign out usually is', async () => {
  const app = await openApp();
  const session = (githubId: number, exp: number) => signSession({ githubId, exp }, SESSION_SECRET);
  const expired = `${SESSION_COOKIE}=${await session(1, NOW.getTime() / 1000 - 1)}`;
  const removed = await app.cookie('member');
  await app.db.sql.query("DELETE FROM users WHERE login = 'member1'");
  const visitors = { anonymous: '', expired, removed, forged: `${SESSION_COOKIE}=abc.def` };
  for (const [name, cookie] of Object.entries(visitors)) {
    for (const [path, next] of [
      ['/', '%2F'],
      ['/dependabot?severity=high', '%2Fdependabot%3Fseverity%3Dhigh'],
    ] as const) {
      const response = await app.get(path, { headers: { cookie } });
      assert.equal(response.status, 200, name);
      const body = await response.text();
      const account = /<div class="who">([\s\S]*?)<\/div>/.exec(body)![1]!;
      assert.equal(account, `<a class="signout" href="/login?next=${next}">Sign in</a>`, `${name} ${path}`);
      assert.doesNotMatch(body, /Sign out|member1|admin1/, name);
      assertNothingPrivate(body, path);
    }
  }
});

test('signed-in users see the same pages whether public access is on or off', async () => {
  const app = await testApp();
  for (const as of ['member', 'admin'] as const) {
    for (const path of ['/', '/dependabot', '/secret-scanning']) {
      await setPublicMode(app.env.DB, false);
      const off = await (await app.get(path, { as })).text();
      await setPublicMode(app.env.DB, true);
      assert.equal(await (await app.get(path, { as })).text(), off, `${as} ${path}`);
      assert.ok(off.includes('Sign out'));
      assert.ok(!off.includes('public repositories only'));
    }
  }
});

test('only the overview and Dependabot open to visitors', async () => {
  const app = await openApp();
  for (const route of PRIVATE_ROUTES) {
    const path = route.pattern.replace(':id', '1').replace(':login', 'member1');
    const response = route.method === 'GET' ? await app.get(path) : await app.post(path);
    if (VIEWER_PATHS.includes(path)) {
      assert.equal(response.status, route.method === 'GET' ? 200 : 303, `${route.method} ${path}`);
    } else {
      assert.equal(response.status, 302, `${route.method} ${path}`);
      assert.match(response.headers.get('location')!, /^\/login/);
    }
  }
  assert.deepEqual(await app.db.sql.query('SELECT public_mode FROM settings'), [{ public_mode: 1 }]);
});

test('switching public access off closes it at once', async () => {
  const app = await openApp();
  assert.equal((await app.get('/')).status, 200);
  await app.post('/admin/public-mode', { public: 'off' }, { as: 'admin' });
  for (const path of VIEWER_PATHS) {
    const response = await app.get(path);
    assert.equal(response.status, 302, path);
    assert.equal(response.headers.get('location'), `/login?next=${encodeURIComponent(path)}`);
  }
});

const HOSTILE_QUERIES = [
  '',
  '?repo=sample-org%2Fpayments-api',
  '?repo=sample-org%2Fpayments-api&repo=sample-user%2Fmap-tool',
  '?repo.not=sample-user%2Fweb-frontend&repo.not=sample-user%2Fmap-tool',
  '?repo=%27+OR+1%3D1+--',
  '?repo.not=x%27%29+OR+1%3D1+--',
  '?owner=sample-org',
  '?visibility=private',
  '?visibility.not=public',
  '?sort=secrets&dir=desc',
  '?sort=snapshot_id',
  '?sort=repo%3B+DROP+TABLE+users',
  '?advisories.min=0&code_scanning.min=0&secrets.min=0',
  '?secrets.min=1',
  '?severity=critical',
  '?page=999999',
  '?kind=secret_scanning',
  '?audience=members&user=admin1&role=admin',
  '?snapshot=test&snapshot_id=test&public_snapshot_id=test',
  '?notice=too-large',
];

test('no address shows a visitor anything private', async () => {
  const app = await openApp();
  for (const path of VIEWER_PATHS) {
    for (const query of HOSTILE_QUERIES) {
      const address = path + query;
      const body = await visit(app, address);
      assertNothingPrivate(body, address);
      // Whatever is asked for, there is never more than the public rows.
      const [, total] = /Showing \d+–\d+ of (\d+)/.exec(body)!;
      assert.ok(Number(total) <= (path === '/' ? 2 : 16), `${address}: ${total}`);
      const head = await app.send(address, { method: 'HEAD' });
      assert.equal(head.status, 200, address);
      assertNothingPrivate(await head.text(), address);
    }
  }
});

test('hidden columns cannot be sorted or filtered by a visitor', async () => {
  const app = await openApp();
  const plain = await visit(app, '/');
  for (const query of ['?sort=secrets', '?sort=advisories&dir=desc', '?secrets.min=1', '?code_scanning.max=0']) {
    assert.equal(await visit(app, `/${query}`), plain.replaceAll('%2F"', `%2F${encodeURIComponent(query)}"`), query);
  }
});

test('asking for a private repository or owner looks like asking for one that does not exist', async () => {
  const app = await openApp();
  const probes = [
    ['/dependabot?repo=', 'sample-org%2Fpayments-api', 'sample-org%2Fno-such-repo'],
    ['/?repo=', 'sample-org%2Finfra-scripts', 'sample-org%2Fno-such-repo'],
    ['/?owner=', 'sample-org', 'nobody-org'],
    ['/dependabot?package=', 'example-merge+2.1.0', 'no-such-package'],
  ] as const;
  for (const [address, real, invented] of probes) {
    // The visitor's own words come back in links and forms, in both spellings.
    const neutral = async (value: string) => {
      let body = await visit(app, address + value);
      const plain = decodeURIComponent(value.replaceAll('+', ' '));
      for (const spelling of [encodeURIComponent(encodeURIComponent(plain)), encodeURIComponent(plain), value, plain]) {
        body = body.replaceAll(spelling, 'X');
      }
      return body.replaceAll(encodeURIComponent(encodeURIComponent(plain).replaceAll('%20', '+')), 'X');
    };
    assert.equal(await neutral(real), await neutral(invented), address + real);
  }
});

test('other spellings of an address lead nowhere private', async () => {
  const app = await openApp();
  for (const path of [
    '/Dependabot',
    '/dependabot/',
    '//dependabot',
    '/%64ependabot',
    '/dependabot%2F..%2Fsecret-scanning',
    '/dependabot/../secret-scanning',
    '/secret-scanning?repo=sample-user%2Fmap-tool',
    '/admin?msg=public-on',
    '/sync/status?run=1',
    '/api/alerts',
  ]) {
    const response = await app.get(path);
    assert.ok([302, 404].includes(response.status), `${path} → ${response.status}`);
    assertNothingPrivate(await response.text(), path);
  }
});

test('a visitor can filter, and the filter stays within the public data', async () => {
  const app = await openApp();
  const filtered = await app.post('/dependabot', [
    ['column', 'repo'],
    ['value', 'sample-org/payments-api'],
    ['value', 'sample-user/map-tool'],
  ]);
  assert.equal(filtered.status, 303);
  // Only the values the public copy offers survive.
  assert.equal(filtered.headers.get('location'), '/dependabot?repo=sample-user%2Fmap-tool');
  assert.ok((await visit(app, filtered.headers.get('location')!)).includes('Showing 1–4 of 4'));

  const hidden = await app.post('/', [['column', 'secrets'], ['min', '1']]);
  assert.equal(hidden.headers.get('location'), '/');
  const foreign = await app.post('/dependabot', [['column', 'repo'], ['value', 'x']], { origin: 'https://evil.example' });
  assert.equal(foreign.status, 403);
});

test('without a current public copy a visitor sees no data, not the full data', async () => {
  const stale = await openApp();
  await stale.db.sql.query("UPDATE sync_state SET snapshot_id = 'newer'");
  for (const app of [await openApp({ results: null }), stale]) {
    for (const path of VIEWER_PATHS) {
      const body = await visit(app, path);
      assert.ok(body.includes('No data yet'), path);
      assert.ok(!body.includes('<table'), path);
      assert.doesNotMatch(body, /class="n"|sample-user/, path);
      assertNothingPrivate(body, path);
    }
    assert.equal((await app.post('/dependabot', [['column', 'severity']])).status, 303);
  }
});

test('a visitor is never told to do an admin\'s job', async () => {
  const empty = await openApp({ results: null });
  await publishSnapshot(empty.db.sql, buildSnapshot([]), { id: 'none', syncedAt: NOW.toISOString(), notice: 'no-apps' });
  const damaged = await openApp();
  await damaged.db.sql.query("UPDATE sync_state SET public_summary = 'not json'");
  const rows = await openApp();
  await rows.db.sql.query("UPDATE repos SET visibility = 'secret'; ");
  await rows.db.sql.query("UPDATE alerts SET severity = 'severe'");
  for (const [app, expected] of [
    [empty, 'No data to show yet.'],
    [damaged, 'The stored data cannot be read.'],
    [rows, 'The stored data cannot be read.'],
  ] as const) {
    for (const path of VIEWER_PATHS) {
      const body = await visit(app, path);
      assert.ok(body.includes(expected), `${expected} ${path}`);
      assert.doesNotMatch(body, /admin|GitHub App/i, `${expected} ${path}`);
    }
  }
});

test('a visitor page needs at most 8 database queries', async () => {
  const app = await openApp();
  const db = app.env.DB;
  let queries = 0;
  app.env.DB = {
    prepare: (sql: string) => {
      queries += 1;
      return db.prepare(sql);
    },
  } as unknown as D1Database;
  for (const path of VIEWER_PATHS) {
    queries = 0;
    await visit(app, `${path}?sort=repo`);
    assert.ok(queries <= 8, `${path}: ${queries}`);
  }
});
