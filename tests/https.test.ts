import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker/index.ts';
import { testApp } from './helpers/app.ts';

test('the deployed Worker sends plain HTTP to HTTPS before doing anything else', async () => {
  const app = await testApp();
  const env = {
    ...app.env,
    DB: { prepare: () => assert.fail('the database was touched') } as unknown as typeof app.env.DB,
  };
  for (const [path, method] of [['/', 'GET'], ['/dependabot?severity=high', 'GET'], ['/admin/users', 'POST']]) {
    const response = await worker.fetch(new Request(`http://dash.example${path}`, { method }), env);
    assert.equal(response.status, 308, path);
    assert.equal(response.headers.get('location'), `https://dash.example${path}`);
  }
});

test('HTTPS requests are handled, and pages tell the browser to stay on HTTPS', async () => {
  const app = await testApp();
  const health = await worker.fetch(new Request('https://dash.example/api/health'), app.env);
  assert.equal(health.status, 200);
  const page = await worker.fetch(new Request('https://dash.example/login'), app.env);
  assert.equal(page.headers.get('strict-transport-security'), 'max-age=31536000');
});
