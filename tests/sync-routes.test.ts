import { test } from 'node:test';
import assert from 'node:assert/strict';
import { saveApp } from '../src/worker/db/apps.ts';
import { toRunState } from '../src/worker/sync/actions.ts';
import { CREDENTIALS_KEY, NOW, testApp } from './helpers/app.ts';
import { rsaKeys } from './helpers/keys.ts';

const TOKEN = 'github_pat_SENTINEL';
const RUNS = 'https://api.github.com/repos/sample-user/dashboard/actions';
const { privateKey } = rsaKeys();

const apiRun = (id: number, status: string, conclusion: string | null = null, path = '.github/workflows/sync.yml') => ({
  id,
  status,
  conclusion,
  path,
  html_url: `https://github.com/sample-user/dashboard/actions/runs/${id}`,
});

interface Options {
  latest?: Array<ReturnType<typeof apiRun> | null>;
  single?: ReturnType<typeof apiRun>;
  dispatch?: () => Response;
  broken?: number;
  env?: Record<string, string>;
  apps?: boolean;
  results?: null;
}

async function setup(options: Options = {}) {
  const calls: Array<{ method: string; url: string; headers: Headers; body: string }> = [];
  const latest = [...(options.latest ?? [apiRun(1, 'completed', 'success')])];
  const fake: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    calls.push({ method: request.method, url: request.url, headers: request.headers, body: await request.text() });
    if (options.broken) return Response.json({ message: `Bad credentials ${TOKEN}` }, { status: options.broken });
    if (request.url === `${RUNS}/workflows/sync.yml/runs?per_page=1`) {
      const run = latest.length > 1 ? latest.shift() : latest[0];
      return Response.json({ workflow_runs: run ? [run] : [] });
    }
    if (request.url === `${RUNS}/workflows/sync.yml/dispatches`) {
      return (
        options.dispatch?.() ??
        Response.json({ workflow_run_id: 77, html_url: 'https://github.com/sample-user/dashboard/actions/runs/77' })
      );
    }
    if (request.url.startsWith(`${RUNS}/runs/`)) {
      return options.single ? Response.json(options.single) : Response.json({ message: 'Not Found' }, { status: 404 });
    }
    throw new Error(request.url);
  };
  const app = await testApp({ fetch: fake, results: options.results, env: { DISPATCH_TOKEN: TOKEN, ...options.env } });
  if (options.apps !== false) {
    await saveApp(app.env.DB, CREDENTIALS_KEY, { appId: '1', pem: privateKey, savedBy: 'admin1' }, NOW);
  }
  const start = () =>
    app.post('/sync', { next: '/dependabot?severity=high' }, { as: 'admin', headers: { accept: 'application/json' } });
  const status = (query = '') => app.get(`/sync/status${query}`, { as: 'admin' });
  const dispatched = () => calls.filter((c) => c.method === 'POST');
  return { app, calls, start, status, dispatched };
}

test('maps GitHub run states', () => {
  assert.equal(toRunState('completed', 'success'), 'succeeded');
  for (const conclusion of ['failure', 'cancelled', 'timed_out', 'skipped', 'action_required', null]) {
    assert.equal(toRunState('completed', conclusion), 'failed', String(conclusion));
  }
  assert.equal(toRunState('in_progress', null), 'running');
  for (const status of ['queued', 'waiting', 'pending', 'requested', null]) {
    assert.equal(toRunState(status, null), 'queued', String(status));
  }
});

test('starts a run on main with the dispatch token', async () => {
  const s = await setup();
  const response = await s.start();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    run: { id: 77, state: 'queued', url: 'https://github.com/sample-user/dashboard/actions/runs/77' },
  });
  const [call] = s.dispatched();
  assert.deepEqual(JSON.parse(call!.body), { ref: 'main' });
  assert.equal(call!.headers.get('authorization'), `Bearer ${TOKEN}`);
  assert.equal(call!.headers.get('user-agent'), 'security-dashboard');
});

test('attaches to a run already queued or running', async () => {
  for (const status of ['queued', 'in_progress']) {
    const s = await setup({ latest: [apiRun(5, status)] });
    const { run } = (await (await s.start()).json()) as { run: { id: number } };
    assert.equal(run.id, 5);
    assert.equal(s.dispatched().length, 0);
  }
});

test('copes with a dispatch that returns no run id', async () => {
  const empty = () => new Response(null, { status: 204 });
  const appeared = await setup({ dispatch: empty, latest: [apiRun(1, 'completed', 'success'), apiRun(9, 'queued')] });
  assert.equal(((await (await appeared.start()).json()) as { run: { id: number } }).run.id, 9);
  const notYet = await setup({ dispatch: empty });
  assert.deepEqual(await (await notYet.start()).json(), { run: null }, 'the previous run is not the new one');
});

test('without JavaScript, starting leads to a status page and back', async () => {
  const s = await setup({ single: apiRun(77, 'in_progress') });
  const response = await s.app.post('/sync', { next: '/dependabot?severity=high' }, { as: 'admin' });
  assert.equal(response.status, 303);
  const location = response.headers.get('location')!;
  assert.equal(location, '/sync?run=77&next=%2Fdependabot%3Fseverity%3Dhigh');
  const page = await (await s.app.get(location, { as: 'admin' })).text();
  assert.ok(page.includes('Sync running'));
  assert.match(page, /href="https:\/\/github\.com\/sample-user\/dashboard\/actions\/runs\/77"/);
  assert.match(page, /href="\/sync\?run=77&amp;next=[^"]+"[^>]*>Refresh/);
  assert.match(page, /href="\/dependabot\?severity=high"[^>]*>Back/);
});

test('the way back is always a local path', async () => {
  const s = await setup();
  const response = await s.app.post('/sync', { next: 'https://evil.example' }, { as: 'admin' });
  assert.equal(response.headers.get('location'), '/sync?run=77&next=%2F');
  const page = await (await s.app.get('/sync?next=//evil.example', { as: 'admin' })).text();
  assert.doesNotMatch(page, /evil\.example/);
});

test('reports the latest or a given run', async () => {
  const s = await setup({ latest: [apiRun(3, 'completed', 'failure')], single: apiRun(8, 'completed', 'success') });
  const latest = (await (await s.status()).json()) as { run: { id: number; state: string } };
  assert.deepEqual([latest.run.id, latest.run.state], [3, 'failed']);
  const given = (await (await s.status('?run=8')).json()) as { run: { id: number; state: string } };
  assert.deepEqual([given.run.id, given.run.state], [8, 'succeeded']);
  assert.deepEqual(await (await (await setup({ latest: [null] })).status()).json(), { run: null });
});

test('only runs of the sync workflow are reported', async () => {
  const other = await setup({ single: apiRun(8, 'completed', 'success', '.github/workflows/deploy.yml') });
  assert.deepEqual(await (await other.status('?run=8')).json(), { run: null });
  const missing = await setup();
  assert.deepEqual(await (await missing.status('?run=999')).json(), { run: null });
});

test('rejects a run id that is not a number', async () => {
  const s = await setup();
  for (const run of ['abc', '-1', '1/../2', '1e3', '']) {
    const response = await s.status(`?run=${encodeURIComponent(run)}`);
    assert.equal(response.status, 400, run);
  }
  assert.equal(s.calls.length, 0);
});

test('GitHub errors become 502 without leaking the token', async (t) => {
  const log = t.mock.method(console, 'error', () => {});
  for (const broken of [401, 403, 422, 500]) {
    const s = await setup({ broken });
    for (const response of [await s.start(), await s.status()]) {
      assert.equal(response.status, 502);
      assert.deepEqual(await response.json(), { error: 'unavailable' });
    }
    const page = await s.app.post('/sync', {}, { as: 'admin' });
    assert.equal(page.status, 502);
    const body = await page.text();
    assert.ok(body.includes('Could not reach GitHub Actions'));
    assert.ok(!body.includes(TOKEN));
  }
  assert.ok(!JSON.stringify(log.mock.calls.map((c) => c.arguments)).includes(TOKEN));
});

test('members and anonymous visitors cannot start or read syncs', async () => {
  const s = await setup();
  assert.equal((await s.app.post('/sync', {}, { as: 'member' })).status, 403);
  assert.equal((await s.app.get('/sync/status', { as: 'member' })).status, 403);
  assert.equal((await s.app.get('/sync', { as: 'member' })).status, 403);
  assert.equal((await s.app.post('/sync')).status, 302);
  assert.equal((await s.app.post('/sync', {}, { as: 'admin', origin: 'https://evil.example' })).status, 403);
  assert.equal(s.calls.length, 0);
});

const header = async (s: Awaited<ReturnType<typeof setup>>, path: string, as: 'admin' | 'member' = 'admin') =>
  (await s.app.get(path, { as })).text();

test('admins get a Sync now button on every table page, members none', async () => {
  const s = await setup();
  for (const path of ['/', '/advisories', '/dependabot', '/code-scanning', '/secret-scanning']) {
    const body = await header(s, path);
    assert.match(body, /<form class="sync" method="post" action="\/sync" data-sync>/);
    assert.match(body, /<button type="submit" class="bt p">Sync now<\/button>/);
    assert.doesNotMatch(await header(s, path, 'member'), /Sync now/);
  }
  assert.match(await header(s, '/dependabot?severity=high'), /name="next" value="\/dependabot\?severity=high"/);
  assert.equal(s.calls.length, 0, 'rendering a page does not call GitHub');
});

test('the button is disabled with a reason when a sync cannot run', async () => {
  const unconfigured = await setup({ env: { DISPATCH_TOKEN: '' } });
  const noRepository = await setup({ env: { SYNC_REPOSITORY: '' } });
  for (const s of [unconfigured, noRepository]) {
    const body = await header(s, '/');
    assert.match(body, /Sync is not configured/);
    assert.match(body, /<button type="button" class="bt p" disabled>Sync now<\/button>/);
    assert.doesNotMatch(body, /data-sync/);
    assert.equal((await s.start()).status, 409);
    assert.equal((await s.status()).status, 409);
  }
  // A new deployment: no Apps and nothing to clear.
  const noApps = await setup({ apps: false, results: null });
  assert.match(await header(noApps, '/'), /Add a GitHub App in Admin/);
  assert.equal((await noApps.start()).status, 409);
  assert.equal(noApps.calls.length, 0);
});

test('a sync can still publish when the last App was just removed', async () => {
  // Removing the last App leaves data on show; a sync is what clears it.
  const s = await setup();
  await s.app.post('/admin/apps/1/remove', {}, { as: 'admin' });
  const body = await header(s, '/');
  assert.match(body, /data-sync/);
});
