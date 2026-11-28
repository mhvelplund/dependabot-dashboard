/** Reads what the sync job published. */
import type { D1Database } from '@cloudflare/workers-types';
import { z } from 'zod';
import { summarySchema, tableFacetsSchema, type Facet, type Summary, type TableId } from '../../shared/model.ts';
import { DataError, parseOwn, parseOwnJson } from '../../shared/validation.ts';

const syncRowSchema = z.object({
  snapshotId: z.string().nullable(),
  syncedAt: z.string().nullable(),
  summary: z.string().nullable(),
  notice: z.literal('no-apps').nullable(),
});

export interface SyncState {
  snapshotId: string | null;
  syncedAt: string | null;
  summary: Summary | null;
  notice: 'no-apps' | null;
  /** What is stored does not match the schemas, typically because it predates them. A sync replaces it. */
  unreadable: boolean;
}

export async function getSyncState(db: D1Database): Promise<SyncState> {
  const found = await db
    .prepare('SELECT snapshot_id AS snapshotId, synced_at AS syncedAt, summary, notice FROM sync_state WHERE id = 1')
    .first();
  const row = parseOwn(syncRowSchema, found, 'The sync state');
  const state: SyncState = { ...row, summary: null, unreadable: false };
  if (row.summary === null) return state;
  try {
    return { ...state, summary: parseOwnJson(summarySchema, row.summary, 'The stored summary') };
  } catch (error) {
    if (!(error instanceof DataError)) throw error;
    console.error(error.message);
    return { ...state, unreadable: true };
  }
}

export async function getFacets(db: D1Database, snapshotId: string, tableId: TableId): Promise<Record<string, Facet>> {
  const row = await db
    .prepare('SELECT data FROM facets WHERE snapshot_id = ? AND table_id = ?')
    .bind(snapshotId, tableId)
    .first<{ data: string }>();
  return row ? parseOwnJson(tableFacetsSchema, row.data, 'The stored filter values') : {};
}
