/** The GitHub Apps. Private keys go in encrypted and are never read back by the Worker. */
import type { D1Database } from '@cloudflare/workers-types';
import { z } from 'zod';
import { appAad, encryptSecret, type SecretBox } from '../../shared/crypto.ts';
import { normalizePrivateKey } from '../../shared/pem.ts';
import { parseOwn } from '../../shared/validation.ts';

export const appSummarySchema = z.object({
  appId: z.int(),
  /** Filled in by the sync job. */
  accountLogin: z.string().nullable(),
  savedAt: z.string(),
  savedBy: z.string(),
  syncStatus: z.enum(['ok', 'error']).nullable(),
  syncMessage: z.string().nullable(),
  syncedAt: z.string().nullable(),
});
export type AppSummary = z.infer<typeof appSummarySchema>;

export async function listApps(db: D1Database): Promise<AppSummary[]> {
  const { results } = await db
    .prepare(
      'SELECT app_id AS appId, account_login AS accountLogin, saved_at AS savedAt, saved_by AS savedBy, ' +
        'sync_status AS syncStatus, sync_message AS syncMessage, synced_at AS syncedAt FROM github_apps ORDER BY app_id',
    )
    .all();
  return parseOwn(z.array(appSummarySchema), results, 'The App list');
}

export type SaveResult =
  | 'added'
  | 'replaced'
  | 'kept'
  | 'bad-app-id'
  | 'key-required'
  | 'bad-key'
  | 'not-configured';

/** Adds an App or replaces its key. A blank key keeps the saved one. */
export async function saveApp(
  db: D1Database,
  keyBase64: string,
  input: { appId: string; pem: string; savedBy: string },
  now: Date,
): Promise<SaveResult> {
  const text = input.appId.trim();
  const appId = Number(text);
  if (!/^[1-9]\d*$/.test(text) || !Number.isSafeInteger(appId)) return 'bad-app-id';
  const existing = await db.prepare('SELECT 1 AS found FROM github_apps WHERE app_id = ?').bind(appId).first();
  if (!input.pem.trim()) return existing ? 'kept' : 'key-required';
  const pem = normalizePrivateKey(input.pem);
  if (!pem) return 'bad-key';

  let box: SecretBox;
  try {
    box = await encryptSecret(pem, keyBase64, appAad(appId));
  } catch {
    return 'not-configured';
  }
  await db
    .prepare(
      'INSERT INTO github_apps (app_id, key_iv, key_ciphertext, saved_at, saved_by) VALUES (?, ?, ?, ?, ?) ' +
        'ON CONFLICT(app_id) DO UPDATE SET key_iv = excluded.key_iv, key_ciphertext = excluded.key_ciphertext, ' +
        'saved_at = excluded.saved_at, saved_by = excluded.saved_by, ' +
        'sync_status = NULL, sync_message = NULL, synced_at = NULL',
    )
    .bind(appId, box.iv, box.ciphertext, now.toISOString(), input.savedBy)
    .run();
  return existing ? 'replaced' : 'added';
}

export async function removeApp(db: D1Database, appId: number): Promise<void> {
  await db.prepare('DELETE FROM github_apps WHERE app_id = ?').bind(appId).run();
}
