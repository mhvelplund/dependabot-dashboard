import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publicSnapshot, buildSnapshot } from '../src/shared/snapshot.ts';
import { getSyncState } from '../src/worker/db/snapshot.ts';
import { mockupResults } from '../fixtures/mockup.ts';
import { testApp } from './helpers/app.ts';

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
