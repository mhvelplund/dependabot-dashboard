import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appAad, decryptSecret } from '../src/shared/crypto.ts';
import { listApps, saveApp } from '../src/worker/db/apps.ts';
import { getPublicMode } from '../src/worker/db/settings.ts';
import { listUsers } from '../src/worker/db/users.ts';
import { CREDENTIALS_KEY, NOW, testApp } from './helpers/app.ts';
import { rsaKeys } from './helpers/keys.ts';

type App = Awaited<ReturnType<typeof testApp>>;

const { privateKey } = rsaKeys();
/** A line from the middle of the key: if it shows up anywhere, the key leaked. */
const SECRET_LINE = privateKey.split('\n')[5]!;

const admin = { as: 'admin' } as const;
const page = async (app: App, path = '/admin') => (await app.get(path, admin)).text();
const stored = async (app: App) => app.db.sql.query('SELECT * FROM github_apps ORDER BY app_id');
const save = (app: App, appId: string, pem: string) =>
  app.post('/admin/apps', { app_id: appId, private_key: pem }, admin);
const location = (response: Response) => response.headers.get('location');
const users = async (app: App) => (await listUsers(app.env.DB)).map((u) => `${u.login}:${u.role}`).sort();

test('saving an app stores an encrypted key and reports it', async () => {
  const app = await testApp();
  const response = await save(app, '123456', privateKey.replaceAll('\n', '\r\n'));
  assert.equal(response.status, 303);
  assert.equal(location(response), '/admin?msg=app-added');
  const [row] = await stored(app);
  assert.equal(row!.app_id, 123456);
  assert.equal(row!.saved_by, 'admin1');
  assert.ok(!JSON.stringify(row).includes('PRIVATE KEY'));
  const box = { iv: row!.key_iv as string, ciphertext: row!.key_ciphertext as string };
  assert.equal(await decryptSecret(box, CREDENTIALS_KEY, appAad(123456)), privateKey);
  assert.ok((await page(app, '/admin?msg=app-added')).includes('GitHub App saved'));
});

test('the saved key never appears in a page or in the app list', async () => {
  const app = await testApp();
  await save(app, '1', privateKey);
  const body = await page(app);
  const [row] = await stored(app);
  for (const secret of [SECRET_LINE, 'BEGIN RSA', row!.key_ciphertext as string, row!.key_iv as string]) {
    assert.ok(!body.includes(secret), secret.slice(0, 20));
    assert.ok(!JSON.stringify(await listApps(app.env.DB)).includes(secret));
  }
  assert.match(body, /<textarea[^>]*name="private_key"[^>]*><\/textarea>/);
});

test('a failure while saving does not log the key', async (t) => {
  const app = await testApp();
  await app.db.sql.query('DROP TABLE github_apps');
  const log = t.mock.method(console, 'error', () => {});
  const response = await save(app, '1', privateKey);
  assert.equal(response.status, 500);
  const logged = JSON.stringify(log.mock.calls.map((c) => c.arguments));
  assert.ok(!logged.includes(SECRET_LINE));
  assert.ok(!(await response.text()).includes(SECRET_LINE));
});

test('a blank key keeps the saved one', async () => {
  const app = await testApp();
  await save(app, '1', privateKey);
  const before = await stored(app);
  assert.equal(location(await save(app, '1', '  \r\n ')), '/admin?msg=app-kept');
  assert.deepEqual(await stored(app), before);
});

test('replacing a key resets the sync result but keeps the account', async () => {
  const app = await testApp();
  await save(app, '1', privateKey);
  await app.db.sql.query(
    "UPDATE github_apps SET account_login = 'sample-org', sync_status = 'error', sync_message = 'HTTP 401', synced_at = '2026-11-27T05:00:00Z'",
  );
  const next = rsaKeys().privateKey;
  assert.equal(location(await save(app, '1', next)), '/admin?msg=app-replaced');
  const [row] = await stored(app);
  assert.equal(row!.sync_status, null);
  assert.equal(row!.sync_message, null);
  assert.equal(row!.account_login, 'sample-org');
});

test('refuses bad app ids and keys', async () => {
  const app = await testApp();
  for (const [appId, pem, code] of [
    ['', privateKey, 'bad-app-id'],
    ['abc', privateKey, 'bad-app-id'],
    ['-1', privateKey, 'bad-app-id'],
    ['1e3', privateKey, 'bad-app-id'],
    ['99999999999999999999', privateKey, 'bad-app-id'],
    ['2', '', 'key-required'],
    ['2', 'not a key', 'bad-key'],
  ]) {
    assert.equal(location(await save(app, appId!, pem!)), `/admin?msg=${code}`, `${appId} ${code}`);
  }
  assert.deepEqual(await stored(app), []);
});

test('saving without a usable CREDENTIALS_KEY says so', async () => {
  const app = await testApp({ env: { CREDENTIALS_KEY: '' } });
  assert.equal(location(await save(app, '1', privateKey)), '/admin?msg=not-configured');
  assert.deepEqual(await stored(app), []);
});

test('app rows show account and result, and can be removed', async () => {
  const app = await testApp();
  await saveApp(app.env.DB, CREDENTIALS_KEY, { appId: '1', pem: privateKey, savedBy: 'admin1' }, NOW);
  await saveApp(app.env.DB, CREDENTIALS_KEY, { appId: '2', pem: privateKey, savedBy: 'admin1' }, NOW);
  await saveApp(app.env.DB, CREDENTIALS_KEY, { appId: '3', pem: privateKey, savedBy: 'admin1' }, NOW);
  await app.db.sql.query(
    "UPDATE github_apps SET account_login = 'sample-org', sync_status = 'ok', synced_at = '2026-11-28T05:20:00Z' WHERE app_id = 1",
  );
  await app.db.sql.query(
    "UPDATE github_apps SET sync_status = 'error', sync_message = 'access: HTTP 401 <bad>', synced_at = '2026-11-28T05:20:00Z' WHERE app_id = 2",
  );
  const body = await page(app);
  assert.ok(body.includes('sample-org'));
  assert.ok(body.includes('OK, 28 Nov 2026, 05:20 UTC'));
  assert.ok(body.includes('access: HTTP 401 &lt;bad&gt;'));
  assert.ok(body.includes('Not yet synced'));
  assert.ok(body.includes('28 Nov 2026 by admin1'));

  assert.equal(location(await app.post('/admin/apps/2/remove', {}, admin)), '/admin?msg=app-removed');
  assert.deepEqual((await stored(app)).map((r) => r.app_id), [1, 3]);
});

test('adds, promotes, demotes and removes users', async () => {
  const app = await testApp();
  const add = await app.post('/admin/users', { username: ' new-person ', role: 'member' }, admin);
  assert.equal(location(add), '/admin?msg=user-added');
  assert.deepEqual(await users(app), ['admin1:admin', 'member1:member', 'new-person:member']);
  assert.equal(
    location(await app.post('/admin/users/new-person/role', { role: 'admin' }, admin)),
    '/admin?msg=role-changed',
  );
  assert.equal(
    location(await app.post('/admin/users/member1/remove', {}, admin)),
    '/admin?msg=user-removed',
  );
  assert.deepEqual(await users(app), ['admin1:admin', 'new-person:admin']);
});

test('invalid username or role is rejected', async () => {
  const app = await testApp();
  for (const fields of [
    { username: 'bad name', role: 'member' },
    { username: '', role: 'member' },
    { username: 'fine', role: 'owner' },
  ]) {
    assert.equal(location(await app.post('/admin/users', fields, admin)), '/admin?msg=user-invalid');
  }
  assert.equal(location(await app.post('/admin/users', { username: 'MEMBER1', role: 'admin' }, admin)), '/admin?msg=user-exists');
  assert.equal(
    location(await app.post('/admin/users/member1/role', { role: 'owner' }, admin)),
    '/admin?msg=user-invalid',
  );
  assert.deepEqual(await users(app), ['admin1:admin', 'member1:member']);
});

test('the server refuses self demotion and self removal', async () => {
  const app = await testApp();
  assert.equal(location(await app.post('/admin/users/admin1/role', { role: 'member' }, admin)), '/admin?msg=refused');
  assert.equal(location(await app.post('/admin/users/ADMIN1/remove', {}, admin)), '/admin?msg=refused');
  assert.deepEqual(await users(app), ['admin1:admin', 'member1:member']);
});

test('your own crown is locked and other crowns toggle', async () => {
  const app = await testApp();
  const body = await page(app);
  assert.match(body, /<button type="button" class="crown on" aria-pressed="true" disabled aria-label="Admin\. You can&#39;t remove your own admin role"/);
  assert.doesNotMatch(body, /action="\/admin\/users\/admin1\//);
  assert.match(body, /action="\/admin\/users\/member1\/role"[\s\S]{0,200}value="admin"[\s\S]{0,300}aria-label="Member\. Click to make admin"/);
  assert.match(body, /action="\/admin\/users\/member1\/remove"/);
  assert.ok(body.includes('>You</span>'));
});

test('the page has the two credential fields and the user form', async () => {
  const body = await page(await testApp());
  for (const text of ['GitHub App credentials', 'App ID', 'Private key (PEM)', 'Save credentials', 'GitHub username', 'Add user']) {
    assert.ok(body.includes(text), text);
  }
});

test('an unknown message code shows nothing', async () => {
  const body = await page(await testApp(), '/admin?msg=<script>');
  assert.ok(!body.includes('<script>'));
  assert.ok(!body.includes('role="status"'));
});

test('members get the denied page and change nothing', async () => {
  const app = await testApp();
  await save(app, '1', privateKey);
  const before = [await stored(app), await users(app)];
  const attempts = [
    app.get('/admin', { as: 'member' }),
    app.post('/admin/apps', { app_id: '9', private_key: privateKey }, { as: 'member' }),
    app.post('/admin/apps/1/remove', {}, { as: 'member' }),
    app.post('/admin/users', { username: 'friend', role: 'admin' }, { as: 'member' }),
    app.post('/admin/users/member1/role', { role: 'admin' }, { as: 'member' }),
    app.post('/admin/users/admin1/remove', {}, { as: 'member' }),
    app.post('/admin/public-mode', { public: 'on' }, { as: 'member' }),
  ];
  for (const response of await Promise.all(attempts)) {
    assert.equal(response.status, 403);
    assert.ok((await response.text()).includes("<h1>You don't have access to Admin</h1>"));
  }
  assert.deepEqual([await stored(app), await users(app)], before);
  assert.equal(await getPublicMode(app.env.DB), false);
});

const switchTo = (app: App, value: string) => app.post('/admin/public-mode', { public: value }, admin);

test('public access is off by default, and the switch offers to turn it on', async () => {
  const app = await testApp();
  assert.equal(await getPublicMode(app.env.DB), false);
  const body = await page(app);
  assert.match(
    body,
    /action="\/admin\/public-mode"><input type="hidden" name="public" value="on"><button type="submit" class="switch" role="switch" aria-checked="false" aria-label="Public access"/,
  );
  for (const text of ['without signing in', 'only to people with access to the repository', 'until the next sync']) {
    assert.ok(body.includes(text), text);
  }
});

test('an admin turns public access on and off', async () => {
  const app = await testApp();
  assert.equal(location(await switchTo(app, 'on')), '/admin?msg=public-on');
  assert.equal(await getPublicMode(app.env.DB), true);
  const on = await page(app, '/admin?msg=public-on');
  assert.match(on, /value="off"><button type="submit" class="switch" role="switch" aria-checked="true"/);
  assert.ok(on.includes('Public access is on.'));

  assert.equal(location(await switchTo(app, 'off')), '/admin?msg=public-off');
  assert.equal(await getPublicMode(app.env.DB), false);
  assert.ok((await page(app, '/admin?msg=public-off')).includes('Public access is off.'));
});

test('anything but on or off changes nothing', async () => {
  const app = await testApp();
  await switchTo(app, 'on');
  for (const value of ['', '1', 'true', 'OFF']) {
    assert.equal(location(await switchTo(app, value)), '/admin?msg=public-invalid', value);
  }
  assert.equal(location(await app.post('/admin/public-mode', {}, admin)), '/admin?msg=public-invalid');
  assert.equal(await getPublicMode(app.env.DB), true);
});

test('admin says when there is no public data to show yet', async () => {
  const waiting = 'No public data yet. It appears after the next sync.';
  assert.ok(!(await page(await testApp())).includes(waiting));
  assert.ok((await page(await testApp({ results: null }))).includes(waiting));
});
