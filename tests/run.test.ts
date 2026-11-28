import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publishSnapshot } from '../src/shared/publish.ts';
import { buildSnapshot } from '../src/shared/snapshot.ts';
import { loadConfig } from '../src/sync/config.ts';
import { createD1Client } from '../src/sync/d1.ts';
import { describeForLog, run, SafeError } from '../src/sync/main.ts';
import { saveApp } from '../src/worker/db/apps.ts';
import { mockupResults } from '../fixtures/mockup.ts';
import { testDb } from './helpers/db.ts';
import { failure, fakeNet, NOW, type Call } from './helpers/github.ts';
import { rsaKeys } from './helpers/keys.ts';

const KEY = Buffer.alloc(32, 3).toString('base64');
const { privateKey } = rsaKeys();

/** Two Apps: 1 belongs to sample-org, 2 to sample-user. */
const ACCOUNTS: Record<string, { login: string; id: number; repos: string[] }> = {
  '1': { login: 'sample-org', id: 10, repos: ['payments-api'] },
  '2': { login: 'sample-user', id: 20, repos: ['web-frontend'] },
};

function github(options: { failApp?: string; accounts?: typeof ACCOUNTS; onGraphql?: () => Promise<void> } = {}) {
  const accounts = options.accounts ?? ACCOUNTS;
  return fakeNet(async ({ url, method, headers, body }: Call) => {
    const credential = headers.get('authorization')!.slice('Bearer '.length);
    // App requests carry a JWT naming the app; later ones the installation token, which names it too.
    const appId = credential.startsWith('token-')
      ? credential.slice('token-'.length)
      : (JSON.parse(Buffer.from(credential.split('.')[1]!, 'base64url').toString()) as { iss: string }).iss;
    const account = accounts[appId]!;
    if (url.pathname === '/app') return Response.json({ owner: { id: account.id, login: account.login } });
    if (url.pathname === '/app/installations') {
      return Response.json([{ id: Number(appId), account: { id: account.id }, suspended_at: null }]);
    }
    if (method === 'POST' && url.pathname.endsWith('/access_tokens')) return Response.json({ token: `token-${appId}` });
    if (url.pathname === '/installation/repositories') {
      return Response.json({
        repositories: account.repos.map((name) => ({
          full_name: `${account.login}/${name}`,
          owner: { login: account.login },
          visibility: 'private',
          private: true,
          html_url: `https://github.com/${account.login}/${name}`,
          archived: false,
        })),
      });
    }
    if (url.pathname === '/graphql') {
      await options.onGraphql?.();
      const { variables } = JSON.parse(body) as { variables: { owner: string; name: string } };
      if (options.failApp === appId) {
        return Response.json({ errors: [{ message: `Could not read ${variables.owner}/${variables.name}` }] });
      }
      return Response.json({
        data: {
          repository: {
            hasVulnerabilityAlertsEnabled: true,
            vulnerabilityAlerts: {
              pageInfo: { hasNextPage: false, endCursor: null },
              nodes: [
                {
                  number: 1,
                  createdAt: '2026-11-24T10:00:00Z',
                  vulnerableRequirements: '1.0.0',
                  securityVulnerability: { severity: 'HIGH', package: { name: 'secretpkg' }, firstPatchedVersion: null },
                  securityAdvisory: { summary: 'Confidential flaw title', severity: 'HIGH', cvssSeverities: null },
                },
              ],
            },
          },
        },
      });
    }
    if (url.pathname.endsWith('/code-scanning/alerts')) return failure(404, 'no analysis found');
    if (url.pathname.endsWith('/secret-scanning/alerts')) return failure(404, 'Secret scanning is disabled on this repository.');
    if (url.pathname.endsWith('/security-advisories')) return failure(404, 'Not Found');
    throw new Error(url.pathname);
  });
}

async function setup(appIds = ['1', '2']) {
  const db = testDb();
  for (const appId of appIds) await saveApp(db.d1, KEY, { appId, pem: privateKey, savedBy: 'admin' }, NOW);
  const log: string[] = [];
  const start = (net = github().net, key = KEY) => run({ db: db.sql, key, net, log: (line) => log.push(line) });
  const apps = () => db.sql.query('SELECT * FROM github_apps ORDER BY app_id');
  const state = async () => (await db.sql.query('SELECT * FROM sync_state'))[0]!;
  const old = () => publishSnapshot(db.sql, buildSnapshot(mockupResults()), { id: 'old', syncedAt: '2026-11-01T00:00:00Z' });
  return { db, log, start, apps, state, old };
}

const SENSITIVE = ['sample-org', 'sample-user', 'payments', 'web-frontend', 'Confidential', 'secretpkg', 'token-', privateKey.split('\n')[5]!];
const assertCountsOnly = (log: string[]) => {
  for (const word of SENSITIVE) assert.ok(!log.join('\n').includes(word), `log mentions ${word.slice(0, 20)}`);
};

test('two apps publish one snapshot', async () => {
  const s = await setup();
  await s.old();
  await s.start();
  const state = await s.state();
  assert.notEqual(state.snapshot_id, 'old');
  assert.equal(state.synced_at, NOW.toISOString());
  const repos = await s.db.sql.query('SELECT full_name, dependabot, code_scanning FROM repos ORDER BY full_name');
  assert.deepEqual(repos, [
    { full_name: 'sample-org/payments-api', dependabot: 1, code_scanning: null },
    { full_name: 'sample-user/web-frontend', dependabot: 1, code_scanning: null },
  ]);
  assert.deepEqual(
    (await s.apps()).map((a) => [a.account_login, a.sync_status, a.sync_message, a.synced_at]),
    [
      ['sample-org', 'ok', null, NOW.toISOString()],
      ['sample-user', 'ok', null, NOW.toISOString()],
    ],
  );
  assert.ok(s.log.some((line) => line.includes('2 repositories')));
  assertCountsOnly(s.log);
});

test('one failing app keeps the old data and says which', async () => {
  const s = await setup();
  await s.old();
  await assert.rejects(s.start(github({ failApp: '2' }).net), /1 of 2 Apps failed/);
  assert.equal((await s.state()).snapshot_id, 'old');
  const [first, second] = await s.apps();
  assert.equal(first!.sync_status, 'ok');
  assert.equal(second!.sync_status, 'error');
  assert.equal(second!.account_login, 'sample-user');
  assert.match(second!.sync_message as string, /Dependabot: Could not read sample-user\/web-frontend/);
  assert.ok(s.log.some((line) => line === 'App 2 of 2 failed: Dependabot, HTTP 200'), s.log.join('\n'));
  assertCountsOnly(s.log);
});

test('an undecryptable key marks the app', async () => {
  const s = await setup(['1']);
  await s.old();
  const { net, calls } = github();
  await assert.rejects(s.start(net, Buffer.alloc(32, 4).toString('base64')), /1 of 1/);
  assert.equal(calls.length, 0);
  const [app] = await s.apps();
  assert.equal(app!.sync_status, 'error');
  assert.match(app!.sync_message as string, /CREDENTIALS_KEY/);
  assert.equal((await s.state()).snapshot_id, 'old');
  assertCountsOnly(s.log);
});

test('no apps publishes an empty snapshot with a notice', async () => {
  const s = await setup([]);
  await s.old();
  await s.start();
  assert.equal((await s.state()).notice, 'no-apps');
  assert.deepEqual(await s.db.sql.query('SELECT * FROM alerts'), []);
});

test('an app that lists the same account twice does not break publishing', async () => {
  const s = await setup();
  await s.start(github({ accounts: { '1': ACCOUNTS['1']!, '2': ACCOUNTS['1']! } }).net);
  assert.equal((await s.db.sql.query('SELECT * FROM repos')).length, 1);
});

test('repositories are read five at a time', async () => {
  const s = await setup(['1']);
  let active = 0;
  let peak = 0;
  const accounts = { '1': { login: 'sample-org', id: 10, repos: Array.from({ length: 17 }, (_, i) => `r${i}`) } };
  await s.start(
    github({
      accounts,
      onGraphql: async () => {
        peak = Math.max(peak, ++active);
        await new Promise((resolve) => setImmediate(resolve));
        active -= 1;
      },
    }).net,
  );
  assert.equal(peak, 5);
  assert.equal((await s.db.sql.query('SELECT * FROM repos')).length, 17);
});

test('only errors written for the log are logged in full', () => {
  assert.equal(describeForLog(new SafeError('Missing environment variable X')), 'Missing environment variable X');
  assert.equal(describeForLog(new TypeError('sample-org/payments-api is odd')), 'unexpected TypeError');
  assert.equal(describeForLog('sample-org'), 'unexpected error');
});

test('config names the missing variable', () => {
  const env = { CLOUDFLARE_ACCOUNT_ID: 'a', CLOUDFLARE_API_TOKEN: 'b', D1_DATABASE_ID: 'c', CREDENTIALS_KEY: 'd' };
  assert.deepEqual(loadConfig(env), {
    cloudflareAccountId: 'a',
    cloudflareApiToken: 'b',
    d1DatabaseId: 'c',
    credentialsKey: 'd',
  });
  for (const name of Object.keys(env)) {
    assert.throws(() => loadConfig({ ...env, [name]: '' }), new RegExp(name));
  }
});

const config = { cloudflareAccountId: 'acct', cloudflareApiToken: 'cf-token', d1DatabaseId: 'db-id', credentialsKey: KEY };

test('the D1 client sends the token and parameters', async () => {
  const { net, calls } = fakeNet(() => Response.json({ success: true, result: [{ results: [{ n: 1 }] }] }));
  assert.deepEqual(await createD1Client(config, net.fetch).query('SELECT ?', [1]), [{ n: 1 }]);
  const [call] = calls;
  assert.equal(call!.url.href, 'https://api.cloudflare.com/client/v4/accounts/acct/d1/database/db-id/query');
  assert.equal(call!.headers.get('authorization'), 'Bearer cf-token');
  assert.deepEqual(JSON.parse(call!.body), { sql: 'SELECT ?', params: [1] });
});

test('a failed D1 query throws without echoing parameters', async () => {
  for (const respond of [
    () => Response.json({ success: false, errors: [{ code: 7500, message: 'no such table: x' }] }, { status: 400 }),
    () => new Response('<html>bad gateway</html>', { status: 502 }),
  ]) {
    const { net } = fakeNet(respond);
    await assert.rejects(createD1Client(config, net.fetch).query('SELECT ?', ['Confidential']), (error: Error) => {
      assert.ok(error instanceof SafeError);
      assert.match(error.message, /^D1 query failed/);
      assert.doesNotMatch(error.message, /Confidential|cf-token/);
      return true;
    });
  }
});
