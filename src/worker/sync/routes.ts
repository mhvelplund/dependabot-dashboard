/** `POST /sync`, `GET /sync` and `GET /sync/status`. The router has already required an admin and same origin. */
import { redirect, safeNextPath } from '../auth/guard.ts';
import { getSyncState } from '../db/snapshot.ts';
import { pageResponse } from '../pages/html.ts';
import { syncPage } from '../pages/sync.ts';
import type { UserContext } from '../router.ts';
import { getRun, isSyncConfigured, latestRun, startRun, type Run } from './actions.ts';
import { syncReadiness } from './readiness.ts';

const GITHUB_PROBLEM =
  'Could not reach GitHub Actions. Check that the dispatch token is valid and that the Sync workflow is enabled.';

const wantsJson = (request: Request): boolean => Boolean(request.headers.get('accept')?.includes('application/json'));

const json = (body: unknown, status = 200): Response =>
  Response.json(body, { status, headers: { 'cache-control': 'private, no-store' } });

const statusAddress = (run: Run | null, next: string): string =>
  `/sync?${new URLSearchParams({ ...(run && { run: String(run.id) }), next })}`;

/** A run id from a query string, `undefined` if absent, null if it is not a positive integer. */
function runId(url: URL): number | null | undefined {
  const text = url.searchParams.get('run');
  if (text === null) return undefined;
  return /^[1-9]\d{0,15}$/.test(text) ? Number(text) : null;
}

/** Reads the requested run, or the latest one. */
const readRun = ({ env, deps }: UserContext, id: number | undefined) =>
  id === undefined ? latestRun(env, deps.fetch) : getRun(env, id, deps.fetch);

function unavailable(error: unknown): void {
  console.error('Sync request failed:', error instanceof Error ? error.message : 'unknown error');
}

export async function postSync(context: UserContext): Promise<Response> {
  const { request, env, deps, user } = context;
  const next = safeNextPath(new URLSearchParams(await request.text()).get('next'));
  const asJson = wantsJson(request);
  const blocked = await syncReadiness(env, (await getSyncState(env.DB, 'members')).summary);
  if (blocked) {
    return asJson
      ? json({ error: 'not-configured' }, 409)
      : pageResponse(syncPage({ user, next, problem: blocked }), 409);
  }
  try {
    const run = await startRun(env, deps.fetch);
    return asJson ? json({ run }) : redirect(statusAddress(run, next), 303);
  } catch (error) {
    unavailable(error);
    return asJson
      ? json({ error: 'unavailable' }, 502)
      : pageResponse(syncPage({ user, next, problem: GITHUB_PROBLEM }), 502);
  }
}

export async function showSync(context: UserContext): Promise<Response> {
  const { env, url, user } = context;
  const next = safeNextPath(url.searchParams.get('next'));
  const id = runId(url);
  if (id === null || !isSyncConfigured(env)) {
    return pageResponse(syncPage({ user, next, problem: 'There is no sync to show.' }), id === null ? 400 : 409);
  }
  try {
    const run = await readRun(context, id);
    return pageResponse(syncPage({ user, next, run, refresh: statusAddress(run, next) }));
  } catch (error) {
    unavailable(error);
    return pageResponse(syncPage({ user, next, problem: 'Could not reach GitHub Actions.' }), 502);
  }
}

export async function syncStatus(context: UserContext): Promise<Response> {
  const id = runId(context.url);
  if (id === null) return json({ error: 'bad-run' }, 400);
  if (!isSyncConfigured(context.env)) return json({ error: 'not-configured' }, 409);
  try {
    return json({ run: await readRun(context, id) });
  } catch (error) {
    unavailable(error);
    return json({ error: 'unavailable' }, 502);
  }
}
