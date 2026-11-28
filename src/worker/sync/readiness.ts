import type { Summary } from '../../shared/model.ts';
import type { Env } from '../env.ts';
import { isSyncConfigured } from './actions.ts';

/** Why a sync cannot be started, or null if it can. */
export async function syncReadiness(env: Env, summary: Summary | null): Promise<string | null> {
  if (!isSyncConfigured(env)) return 'Sync is not configured';
  const apps = await env.DB.prepare('SELECT COUNT(*) AS n FROM github_apps').first<{ n: number }>();
  // With no App left but data still on show, a sync is what clears it.
  if (!Number(apps?.n) && !summary?.repoCount) return 'Add a GitHub App in Admin';
  return null;
}
