/** Starts and reads runs of the sync workflow, with a token that may only do that. */
import type { Env } from '../env.ts';

const WORKFLOW = 'sync.yml';
const WORKFLOW_PATH = `.github/workflows/${WORKFLOW}`;
/** The branch the workflow is started on. */
const REF = 'main';

export type RunState = 'queued' | 'running' | 'succeeded' | 'failed';

export interface Run {
  id: number;
  state: RunState;
  url: string;
}

export class ActionsError extends Error {
  status: number;
  constructor(status: number) {
    super(`GitHub Actions request failed with HTTP ${status}`);
    this.name = 'ActionsError';
    this.status = status;
  }
}

interface ApiRun {
  id: number;
  status: string | null;
  conclusion: string | null;
  path?: string;
  html_url: string;
}

export function toRunState(status: string | null, conclusion: string | null): RunState {
  if (status === 'completed') return conclusion === 'success' ? 'succeeded' : 'failed';
  return status === 'in_progress' ? 'running' : 'queued';
}

export const isSyncConfigured = (env: Env): boolean =>
  Boolean(env.DISPATCH_TOKEN) && /^[\w.-]+\/[\w.-]+$/.test(env.SYNC_REPOSITORY);

const toRun = (run: ApiRun): Run => ({ id: run.id, state: toRunState(run.status, run.conclusion), url: run.html_url });

async function call(env: Env, fetchFn: typeof fetch, path: string, payload?: unknown): Promise<Response> {
  return fetchFn(`https://api.github.com/repos/${env.SYNC_REPOSITORY}/actions${path}`, {
    method: payload === undefined ? 'GET' : 'POST',
    headers: {
      authorization: `Bearer ${env.DISPATCH_TOKEN}`,
      accept: 'application/vnd.github+json',
      'user-agent': 'security-dashboard',
      'x-github-api-version': '2026-03-10',
    },
    ...(payload !== undefined && { body: JSON.stringify(payload) }),
  });
}

export async function latestRun(env: Env, fetchFn: typeof fetch): Promise<Run | null> {
  const response = await call(env, fetchFn, `/workflows/${WORKFLOW}/runs?per_page=1`);
  if (!response.ok) throw new ActionsError(response.status);
  const { workflow_runs: runs } = (await response.json()) as { workflow_runs: ApiRun[] };
  return runs[0] ? toRun(runs[0]) : null;
}

/** A run of the sync workflow, or null if there is none with that id. */
export async function getRun(env: Env, id: number, fetchFn: typeof fetch): Promise<Run | null> {
  const response = await call(env, fetchFn, `/runs/${id}`);
  if (response.status === 404) return null;
  if (!response.ok) throw new ActionsError(response.status);
  const run = (await response.json()) as ApiRun;
  return run.path?.startsWith(WORKFLOW_PATH) ? toRun(run) : null;
}

/**
 * Starts a sync, or returns the one already queued or running. Null means it was started but GitHub does not list it
 * yet.
 */
export async function startRun(env: Env, fetchFn: typeof fetch): Promise<Run | null> {
  const latest = await latestRun(env, fetchFn);
  if (latest && (latest.state === 'queued' || latest.state === 'running')) return latest;

  const response = await call(env, fetchFn, `/workflows/${WORKFLOW}/dispatches`, { ref: REF });
  if (!response.ok) throw new ActionsError(response.status);
  if (response.status === 204) {
    const next = await latestRun(env, fetchFn);
    return next && next.id !== latest?.id ? next : null;
  }
  const started = (await response.json()) as { workflow_run_id: number; html_url: string };
  return { id: started.workflow_run_id, state: 'queued', url: started.html_url };
}
