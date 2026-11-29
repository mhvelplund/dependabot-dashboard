/** Dashboard settings: one row. */
import type { D1Database } from '@cloudflare/workers-types';
import { z } from 'zod';
import { parseOwn } from '../../shared/validation.ts';

const settingsSchema = z.object({ publicMode: z.union([z.literal(0), z.literal(1)]) });

/** Whether visitors who are not signed in may see the public copy. */
export async function getPublicMode(db: D1Database): Promise<boolean> {
  const row = await db.prepare('SELECT public_mode AS publicMode FROM settings WHERE id = 1').first();
  return parseOwn(settingsSchema, row, 'The settings').publicMode === 1;
}

export async function setPublicMode(db: D1Database, on: boolean): Promise<void> {
  await db
    .prepare('UPDATE settings SET public_mode = ? WHERE id = 1')
    .bind(on ? 1 : 0)
    .run();
}
