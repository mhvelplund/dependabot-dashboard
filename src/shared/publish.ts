/**
 * Writes a snapshot next to the current one, switches the dashboard to it with a single statement, then deletes the
 * rest. A failure at any earlier point leaves the dashboard on the old data.
 */
import { severityRank, snapshotSchema, type AlertRow, type RepoRow, type Snapshot } from './model.ts';
import type { AlertRecord, RepoRecord } from './records.ts';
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

export async function publishSnapshot(
  db: SqlClient,
  snapshot: Snapshot,
  opts: { id: string; syncedAt: string; notice?: 'no-apps'; maxRows?: number },
): Promise<void> {
  const maxRows = opts.maxRows ?? MAX_ROWS;
  // Checked before anything is written.
  const checked = parseOwn(snapshotSchema, snapshot, 'The snapshot');
  await insert(db, 'alerts', opts.id, checked.alerts.map(alertRecord), maxRows);
  await insert(db, 'repos', opts.id, checked.repos.map(repoRecord), maxRows);
  const facets = Object.entries(checked.facets).map(([table_id, data]) => ({ table_id, data: JSON.stringify(data) }));
  await insert(db, 'facets', opts.id, facets, maxRows);
  await db.query('UPDATE sync_state SET snapshot_id = ?, synced_at = ?, summary = ?, notice = ? WHERE id = 1', [
    opts.id,
    opts.syncedAt,
    JSON.stringify(checked.summary),
    opts.notice ?? null,
  ]);
  for (const table of ['alerts', 'repos', 'facets']) {
    await db.query(`DELETE FROM ${table} WHERE snapshot_id <> ?`, [opts.id]);
  }
}
