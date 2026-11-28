/**
 * A pretend GitHub Actions API for local development: a run is queued for 3 seconds, runs until 12, then ends as
 * chosen by `/dev/sync?outcome=success|failure`. State lives as long as the dev server process.
 */
interface FakeRun {
  id: number;
  startedAt: number;
  outcome: 'success' | 'failure';
  finished: boolean;
}

const QUEUED_MS = 3000;
const DONE_MS = 12_000;

let outcome: FakeRun['outcome'] = 'success';
let current: FakeRun | null = null;

export function chooseOutcome(value: string | null): void {
  outcome = value === 'failure' ? 'failure' : 'success';
}

/** A fetch that answers the Actions API itself; `onSuccess` stands in for the workflow publishing data. */
export function fakeActions(onSuccess: () => Promise<void>): typeof fetch {
  return async (input, init) => {
    const request = new Request(input, init);
    const path = new URL(request.url).pathname;
    if (!/^\/repos\/[^/]+\/[^/]+\/actions\//.test(path)) return fetch(request);

    if (path.endsWith('/dispatches')) {
      current = { id: Date.now(), startedAt: Date.now(), outcome, finished: false };
      return Response.json({ workflow_run_id: current.id, html_url: `https://github.com/dev/dashboard/actions/runs/${current.id}` });
    }
    const run = current;
    if (!run) return Response.json({ workflow_runs: [] });
    const age = Date.now() - run.startedAt;
    if (age >= DONE_MS && !run.finished) {
      run.finished = true;
      if (run.outcome === 'success') await onSuccess();
    }
    const state = {
      id: run.id,
      status: age < QUEUED_MS ? 'queued' : age < DONE_MS ? 'in_progress' : 'completed',
      conclusion: age < DONE_MS ? null : run.outcome,
      path: '.github/workflows/sync.yml',
      html_url: `https://github.com/dev/dashboard/actions/runs/${run.id}`,
    };
    return Response.json(path.endsWith('/runs') ? { workflow_runs: [state] } : state);
  };
}
