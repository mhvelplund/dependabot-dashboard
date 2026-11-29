/**
 * Writes a snapshot and its public copy next to the current ones, switches the dashboard to both with a single
 * statement, then deletes the rest. A failure at any earlier point leaves the dashboard on the old data.
 */
import {
  PUBLIC_ID_SUFFIX,
  severityRank,
  snapshotSchema,
  type AlertRow,
  type RepoRow,
  type Snapshot,
} from './model.ts';
import type { AlertRecord, RepoRecord } from './records.ts';
import { publicSnapshot } from './snapshot.ts';
import type { SqlClient } from './sql.ts';
import { parseOwn } from './validation.ts';

const MAX_ROWS = 500;
/** Characters per bound JSON parameter; keeps it under D1's 2 MB value limit even for multi-byte text. */
const MAX_CHARS = 500_000;

type Row = Record<string, string | number | null>;

const repoRecord = (r: RepoRow): RepoRecord => ({
  full_name: r.fullName,
  owner: r.owner,
  visibility: r.visibility,
  url: r.url,
  advisories: r.counts.advisory,
  dependabot: r.counts.dependabot,
  code_scanning: r.counts.code_scanning,
  secret_scanning: r.counts.secret_scanning,
  total_open: r.totalOpen,
});

const alertRecord = (a: AlertRow): AlertRecord => ({
  kind: a.kind,
  repo: a.repo,
  ref: a.ref,
  title: a.title,
  url: a.url,
  opened_at: a.openedAt,
  severity: a.severity,
  severity_rank: a.severity === null ? null : severityRank(a.severity),
  cvss: a.cvss,
  package: a.package,
  fix_version: a.fixVersion,
  state: a.state,
  rule_id: a.ruleId,
  tool: a.tool,
  location: a.location,
  validity: a.validity,
  bypassed: a.bypassed,
});

/** JSON arrays of at most `maxRows` rows and MAX_CHARS characters (a single larger row goes alone). */
function* chunks(rows: Row[], maxRows: number): Generator<string> {
  let parts: string[] = [];
  let size = 2;
  for (const row of rows) {
    const part = JSON.stringify(row);
    if (parts.length > 0 && (parts.length >= maxRows || size + part.length + 1 > MAX_CHARS)) {
      yield `[${parts.join(',')}]`;
      parts = [];
      size = 2;
    }
    parts.push(part);
    size += part.length + 1;
  }
  if (parts.length > 0) yield `[${parts.join(',')}]`;
}

async function insert(db: SqlClient, table: string, id: string, rows: Row[], maxRows: number): Promise<void> {
  const columns = Object.keys(rows[0] ?? {});
  // Table and column names come from the record builders above, never from data.
  const sql =
    `INSERT INTO ${table} (snapshot_id, ${columns.join(', ')}) ` +
    `SELECT ?, ${columns.map((c) => `json_extract(value, '$.${c}')`).join(', ')} FROM json_each(?)`;
  for (const chunk of chunks(rows, maxRows)) await db.query(sql, [id, chunk]);
}

async function insertSnapshot(db: SqlClient, id: string, snapshot: Snapshot, maxRows: number): Promise<void> {
  await insert(db, 'alerts', id, snapshot.alerts.map(alertRecord), maxRows);
  await insert(db, 'repos', id, snapshot.repos.map(repoRecord), maxRows);
  const facets = Object.entries(snapshot.facets).map(([table_id, data]) => ({ table_id, data: JSON.stringify(data) }));
  await insert(db, 'facets', id, facets, maxRows);
}

export async function publishSnapshot(
  db: SqlClient,
  snapshot: Snapshot,
  opts: { id: string; syncedAt: string; notice?: 'no-apps'; maxRows?: number },
): Promise<void> {
  const maxRows = opts.maxRows ?? MAX_ROWS;
  // Checked before anything is written.
  const checked = parseOwn(snapshotSchema, snapshot, 'The snapshot');
  const visible = publicSnapshot(checked);
  const publicId = `${opts.id}${PUBLIC_ID_SUFFIX}`;
  await insertSnapshot(db, opts.id, checked, maxRows);
  await insertSnapshot(db, publicId, visible, maxRows);
  await db.query(
    'UPDATE sync_state SET snapshot_id = ?, synced_at = ?, summary = ?, notice = ?, public_snapshot_id = ?, ' +
      'public_summary = ? WHERE id = 1',
    [
      opts.id,
      opts.syncedAt,
      JSON.stringify(checked.summary),
      opts.notice ?? null,
      publicId,
      JSON.stringify(visible.summary),
    ],
  );
  for (const table of ['alerts', 'repos', 'facets']) {
    await db.query(`DELETE FROM ${table} WHERE snapshot_id NOT IN (?, ?)`, [opts.id, publicId]);
  }
}
