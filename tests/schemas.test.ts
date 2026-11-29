import { test } from 'node:test';
import assert from 'node:assert/strict';
import { snapshotSchema } from '../src/shared/model.ts';
import { publishSnapshot } from '../src/shared/publish.ts';
import { buildSnapshot } from '../src/shared/snapshot.ts';
import { DataError } from '../src/shared/validation.ts';
import { describeForLog } from '../src/sync/main.ts';
import { saveApp } from '../src/worker/db/apps.ts';
import { mockupResults } from '../fixtures/mockup.ts';
import { largeResults } from '../fixtures/large.ts';
import { CREDENTIALS_KEY, NOW, testApp } from './helpers/app.ts';
import { testDb } from './helpers/db.ts';
import { rsaKeys } from './helpers/keys.ts';

const mockup = () => structuredClone(buildSnapshot(mockupResults()));
const publish = (db: ReturnType<typeof testDb>, snapshot: ReturnType<typeof mockup>, id: string) =>
  publishSnapshot(db.sql, snapshot, { id, syncedAt: '2026-11-28T06:10:00Z' });

test('built snapshots match the schema unchanged', () => {
  for (const results of [mockupResults(), largeResults(), []]) {
    const snapshot = buildSnapshot(results);
    assert.deepEqual(snapshotSchema.parse(snapshot), snapshot);
  }
});

test('the schema rejects impossible values', () => {
  const broken: Array<(s: ReturnType<typeof mockup>) => void> = [
    (s) => (s.alerts[0]!.severity = 'severe' as 'high'),
    (s) => (s.alerts[0]!.cvss = Number.NaN),
    (s) => (s.alerts[0]!.repo = ''),
    (s) => (s.repos[0]!.counts.dependabot = -1),
    (s) => delete (s.summary.totals as Partial<typeof s.summary.totals>).advisory,
    (s) => (s.summary.repoCount = 1.5),
    (s) => delete (s.facets as Partial<typeof s.facets>).repos,
  ];
  for (const [i, damage] of broken.entries()) {
    const snapshot = mockup();
    damage(snapshot);
    assert.equal(snapshotSchema.safeParse(snapshot).success, false, `case ${i}`);
  }
});

test('an invalid snapshot is not written, and the error names the place but not the data', async () => {
  const db = testDb();
  await publish(db, mockup(), 'good');
  const snapshot = mockup();
  snapshot.alerts[3]!.severity = 'sample-org-secret' as 'high';
  await assert.rejects(publish(db, snapshot, 'bad'), (error: Error) => {
    assert.ok(error instanceof DataError);
    assert.match(error.message, /^The snapshot failed validation at alerts\.3\.severity$/);
    assert.equal(describeForLog(error), error.message, 'safe for the public log');
    return true;
  });
  const ids = await db.sql.query('SELECT DISTINCT snapshot_id AS id FROM alerts ORDER BY id');
  assert.deepEqual(ids, [{ id: 'good' }, { id: 'good:public' }]);
});

const DAMAGE: Record<string, string> = {
  'summary of another shape': `UPDATE sync_state SET summary = '{"repoCount":"many"}'`,
  'summary that is not JSON': `UPDATE sync_state SET summary = 'not json'`,
  'facets of another shape': `UPDATE facets SET data = '{"repo":{"values":"x"}}'`,
  'alert and repository rows of another shape': `UPDATE alerts SET severity = 'severe'; UPDATE repos SET visibility = 'secret'`,
};

for (const [name, sql] of Object.entries(DAMAGE)) {
  test(`stored data that no longer matches is reported, and a sync can still be started: ${name}`, async () => {
    const app = await testApp({ env: { DISPATCH_TOKEN: 't' } });
    await saveApp(app.env.DB, CREDENTIALS_KEY, { appId: '1', pem: rsaKeys().privateKey, savedBy: 'a' }, NOW);
    app.db.raw.exec(sql);
    for (const path of ['/', '/dependabot']) {
      const response = await app.get(path, { as: 'admin' });
      assert.equal(response.status, 200, path);
      const body = await response.text();
      assert.ok(body.includes('The stored data cannot be read'), path);
      assert.doesNotMatch(body, /<table/, 'no table that could pass for "no alerts"');
      assert.match(body, /data-sync/);
    }
    assert.equal((await app.get('/admin', { as: 'admin' })).status, 200);
    const filter = await app.post('/dependabot', [['column', 'severity'], ['value', 'high']], { as: 'admin' });
    assert.equal(filter.status, 303);
  });
}
