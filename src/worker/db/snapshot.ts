/** Reads what the sync job published. */
import type { D1Database } from '@cloudflare/workers-types';
import type { Facet, Summary, TableId } from '../../shared/model.ts';

export interface SyncState {
  snapshotId: string | null;
  syncedAt: string | null;
  summary: Summary | null;
  notice: 'no-apps' | null;
}

export async function getSyncState(db: D1Database): Promise<SyncState> {
  const row = await db
    .prepare('SELECT snapshot_id AS snapshotId, synced_at AS syncedAt, summary, notice FROM sync_state WHERE id = 1')
    .first<Omit<SyncState, 'summary'> & { summary: string | null }>();
  return {
    snapshotId: row?.snapshotId ?? null,
    syncedAt: row?.syncedAt ?? null,
    summary: row?.summary ? (JSON.parse(row.summary) as Summary) : null,
    notice: row?.notice ?? null,
  };
}

export async function getFacets(db: D1Database, snapshotId: string, tableId: TableId): Promise<Record<string, Facet>> {
  const row = await db
    .prepare('SELECT data FROM facets WHERE snapshot_id = ? AND table_id = ?')
    .bind(snapshotId, tableId)
    .first<{ data: string }>();
  return row ? (JSON.parse(row.data) as Record<string, Facet>) : {};
}
