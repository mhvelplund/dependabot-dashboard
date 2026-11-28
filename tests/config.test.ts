import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderConfig } from '../scripts/render-config.ts';

type Config = {
  main: string;
  workers_dev: boolean;
  routes?: unknown;
  vars: Record<string, string>;
  d1_databases: Array<Record<string, string>>;
  assets: Record<string, string>;
};
const render = (env: Record<string, string>) => renderConfig(env) as unknown as Config;

test('without a domain it deploys to workers.dev', () => {
  const config = render({});
  assert.equal(config.workers_dev, true);
  assert.equal(config.routes, undefined);
  assert.equal(config.d1_databases[0]!.database_id, 'local');
  assert.equal(config.main, 'src/worker/index.ts');
  assert.equal(config.assets.directory, './public');
});

test('a domain becomes a custom domain route', () => {
  const config = render({ DOMAIN: 'dash.example.com', D1_DATABASE_ID: 'abc' });
  assert.equal(config.workers_dev, false);
  assert.deepEqual(config.routes, [{ pattern: 'dash.example.com', custom_domain: true }]);
  assert.equal(config.d1_databases[0]!.database_id, 'abc');
});

test('SYNC_REPOSITORY falls back to GITHUB_REPOSITORY', () => {
  assert.equal(render({ GITHUB_REPOSITORY: 'a/b' }).vars.SYNC_REPOSITORY, 'a/b');
  assert.equal(render({ GITHUB_REPOSITORY: 'a/b', SYNC_REPOSITORY: 'c/d' }).vars.SYNC_REPOSITORY, 'c/d');
  assert.equal(render({ BOOTSTRAP_ADMIN: 'me' }).vars.BOOTSTRAP_ADMIN, 'me');
});

test('secrets never end up in the config', () => {
  const output = JSON.stringify(
    render({ SESSION_SECRET: 'S1', CREDENTIALS_KEY: 'S2', GITHUB_CLIENT_SECRET: 'S3', DISPATCH_TOKEN: 'S4' }),
  );
  assert.doesNotMatch(output, /SESSION_SECRET|CREDENTIALS_KEY|CLIENT_SECRET|DISPATCH_TOKEN|S[1-4]/);
});
