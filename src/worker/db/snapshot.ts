/** Reads what the sync job published. */
import type { D1Database } from '@cloudflare/workers-types';
import { z } from 'zod';
import {
  PUBLIC_ID_SUFFIX,
  summarySchema,
  tableFacetsSchema,
  type Facet,
  type Summary,
  type TableId,
} from '../../shared/model.ts';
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

/** Who is reading: signed-in users see everything, visitors only the public copy. */
export type Audience = 'members' | 'public';

/** True when the public copy belongs to the current snapshot. */
const CURRENT_PUBLIC = `public_snapshot_id = snapshot_id || '${PUBLIC_ID_SUFFIX}'`;

/** The public query never reads the full snapshot's id or summary, so it cannot fall back to them. */
const COPIES: Record<Audience, string> = {
  members: 'snapshot_id AS snapshotId, summary',
  public:
    `CASE WHEN ${CURRENT_PUBLIC} THEN public_snapshot_id END AS snapshotId, ` +
    `CASE WHEN ${CURRENT_PUBLIC} THEN public_summary END AS summary`,
};

export async function getSyncState(db: D1Database, audience: Audience): Promise<SyncState> {
  const found = await db
    .prepare(`SELECT ${COPIES[audience]}, synced_at AS syncedAt, notice FROM sync_state WHERE id = 1`)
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
