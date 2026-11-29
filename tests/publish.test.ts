import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publishSnapshot } from '../src/shared/publish.ts';
import { buildSnapshot, publicSnapshot } from '../src/shared/snapshot.ts';
import type { SqlClient } from '../src/shared/sql.ts';
import { mockupResults } from '../fixtures/mockup.ts';
import { largeResults } from '../fixtures/large.ts';
import { testDb } from './helpers/db.ts';

const AT = '2026-11-28T06:10:00Z';
const mockup = buildSnapshot(mockupResults());

const count = async (db: SqlClient, table: string, where = '1', params: unknown[] = []): Promise<number> =>
  Number((await db.query(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`, params))[0]!.n);
const state = async (db: SqlClient) => (await db.query('SELECT * FROM sync_state WHERE id = 1'))[0]!;

test('publishes rows and points sync_state at them', async () => {
  const { sql } = testDb();
  await publishSnapshot(sql, mockup, { id: 'a', syncedAt: AT });
  assert.equal(await count(sql, 'alerts', "snapshot_id = 'a'"), mockup.alerts.length);
  assert.equal(await count(sql, 'repos', "snapshot_id = 'a'"), mockup.repos.length);
  assert.equal(await count(sql, 'facets', "snapshot_id = 'a'"), 5);
  const row = await state(sql);
  assert.equal(row.snapshot_id, 'a');
  assert.equal(row.synced_at, AT);
  assert.equal(row.notice, null);
  assert.deepEqual(JSON.parse(row.summary as string), mockup.summary);
});

test('stores every alert field and the severity rank', async () => {
  const { sql } = testDb();
  await publishSnapshot(sql, mockup, { id: 'a', syncedAt: AT });
  const [row] = await sql.query("SELECT * FROM alerts WHERE kind = 'dependabot' AND ref = '3'");
  assert.deepEqual(row, {
    snapshot_id: 'a',
    kind: 'dependabot',
    repo: 'sample-org/infra-scripts',
    ref: '3',
    title: 'Path traversal in demo-archive extraction',
    url: 'https://github.com/sample-org/infra-scripts/security/dependabot/3',
    opened_at: '2026-11-17T12:00:00Z',
    severity: 'high',
    severity_rank: 6,
    cvss: 7.8,
    package: 'demo-archive 1.8.0',
    fix_version: null,
    state: null,
    rule_id: null,
    tool: null,
    location: null,
    validity: null,
    bypassed: null,
  });
});

test('stores "not enabled" as NULL in the repos table', async () => {
  const { sql } = testDb();
  const results = mockupResults();
  results[0]!.alerts.code_scanning = null;
  await publishSnapshot(sql, buildSnapshot(results), { id: 'a', syncedAt: AT });
  const [row] = await sql.query('SELECT * FROM repos WHERE full_name = ?', [results[0]!.fullName]);
  assert.equal(row!.code_scanning, null);
  assert.equal(row!.dependabot, 8);
  assert.equal(row!.total_open, 10);
});

test('replaces the previous snapshot', async () => {
  const { sql } = testDb();
  await publishSnapshot(sql, mockup, { id: 'a', syncedAt: AT });
  await publishSnapshot(sql, mockup, { id: 'b', syncedAt: AT });
  for (const table of ['alerts', 'repos', 'facets']) {
    assert.equal(await count(sql, table, "snapshot_id IN ('a', 'a:public')"), 0, table);
    assert.ok((await count(sql, table, "snapshot_id = 'b'")) > 0, table);
    assert.ok((await count(sql, table, "snapshot_id = 'b:public'")) > 0, table);
  }
});

test('a failure before the switch keeps the old data', async () => {
  const { sql } = testDb();
  await publishSnapshot(sql, mockup, { id: 'a', syncedAt: AT });
  const failing: SqlClient = {
    query: async (statement, params) => {
      if (statement.startsWith('INSERT INTO facets')) throw new Error('boom');
      return sql.query(statement, params);
    },
  };
  await assert.rejects(publishSnapshot(failing, mockup, { id: 'b', syncedAt: AT }), /boom/);
  assert.equal((await state(sql)).snapshot_id, 'a');
  assert.equal(await count(sql, 'alerts', "snapshot_id = 'a'"), mockup.alerts.length);
});

test('the next publish removes rows left by a failed one', async () => {
  const { sql } = testDb();
  const failing: SqlClient = {
    query: async (statement, params) => {
      if (statement.startsWith('INSERT INTO facets')) throw new Error('boom');
      return sql.query(statement, params);
    },
  };
  await assert.rejects(publishSnapshot(failing, mockup, { id: 'broken', syncedAt: AT }));
  await publishSnapshot(sql, mockup, { id: 'b', syncedAt: AT });
  assert.equal(await count(sql, 'alerts', "snapshot_id = 'broken'"), 0);
});

test('chunks large inserts', async () => {
  const { sql } = testDb();
  const large = buildSnapshot(largeResults());
  const chunkSizes: number[] = [];
  const recording: SqlClient = {
    query: async (statement, params) => {
      if (statement.startsWith('INSERT INTO alerts')) chunkSizes.push(JSON.parse(params![1] as string).length);
      return sql.query(statement, params);
    },
  };
  await publishSnapshot(recording, large, { id: 'a', syncedAt: AT, maxRows: 100 });
  assert.ok(chunkSizes.length >= 10);
  assert.ok(chunkSizes.every((n) => n <= 100));
  assert.equal(await count(sql, 'alerts', "snapshot_id = 'a'"), large.alerts.length);
});

test('chunks by size as well as by row count', async () => {
  const { sql } = testDb();
  const results = mockupResults();
  for (const a of results[0]!.alerts.dependabot!) a.title = 'x'.repeat(200_000);
  const lengths: number[] = [];
  const recording: SqlClient = {
    query: async (statement, params) => {
      if (statement.startsWith('INSERT INTO alerts')) lengths.push((params![1] as string).length);
      return sql.query(statement, params);
    },
  };
  await publishSnapshot(recording, buildSnapshot(results), { id: 'a', syncedAt: AT });
  assert.ok(lengths.length >= 4);
  assert.ok(lengths.every((n) => n <= 500_000));
});

test('an empty snapshot clears data and records the notice', async () => {
  const { sql } = testDb();
  await publishSnapshot(sql, mockup, { id: 'a', syncedAt: AT });
  await publishSnapshot(sql, buildSnapshot([]), { id: 'b', syncedAt: AT, notice: 'no-apps' });
  assert.equal(await count(sql, 'alerts'), 0);
  assert.equal(await count(sql, 'repos'), 0);
  const row = await state(sql);
  assert.equal(row.notice, 'no-apps');
  assert.equal(row.snapshot_id, 'b');
});

test('publishes a public copy beside the full snapshot and points sync_state at it', async () => {
  const { sql } = testDb();
  await publishSnapshot(sql, mockup, { id: 'a', syncedAt: AT });
  const row = await state(sql);
  assert.equal(row.public_snapshot_id, 'a:public');
  assert.deepEqual(JSON.parse(row.public_summary as string), publicSnapshot(mockup).summary);
  assert.equal(await count(sql, 'alerts', "snapshot_id = 'a:public'"), 16);
  assert.equal(await count(sql, 'repos', "snapshot_id = 'a:public'"), 2);
  assert.equal(await count(sql, 'facets', "snapshot_id = 'a:public'"), 5);
  const leaked = "snapshot_id = 'a:public' AND (kind <> 'dependabot' OR repo LIKE 'sample-org/%')";
  assert.equal(await count(sql, 'alerts', leaked), 0);
});

test('a failure while writing the public copy keeps both old copies', async () => {
  const { sql } = testDb();
  await publishSnapshot(sql, mockup, { id: 'a', syncedAt: AT });
  const failing: SqlClient = {
    query: async (statement, params) => {
      if (statement.startsWith('INSERT') && params![0] === 'b:public') throw new Error('boom');
      return sql.query(statement, params);
    },
  };
  await assert.rejects(publishSnapshot(failing, mockup, { id: 'b', syncedAt: AT }), /boom/);
  const row = await state(sql);
  assert.equal(row.snapshot_id, 'a');
  assert.equal(row.public_snapshot_id, 'a:public');
  assert.equal(await count(sql, 'alerts', "snapshot_id = 'a:public'"), 16);
});

test('public mode starts switched off', async () => {
  const { sql } = testDb();
  assert.deepEqual(await sql.query('SELECT * FROM settings'), [{ id: 1, public_mode: 0 }]);
  await assert.rejects(sql.query('UPDATE settings SET public_mode = 2'), /CHECK/);
  await assert.rejects(sql.query('INSERT INTO settings (id) VALUES (2)'), /CHECK/);
});
