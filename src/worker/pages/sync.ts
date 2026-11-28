/** The "Sync now" control in the page header, and the status page used without JavaScript. */
import type { User } from '../db/users.ts';
import type { Run } from '../sync/actions.ts';
import { html, safeGitHubUrl, type SafeHtml } from './html.ts';
import { renderLayout } from './layout.ts';

/** `next` is where the status page's Back link returns to. `blocked` is why a sync cannot be started. */
export function syncControl(next: string, blocked: string | null): SafeHtml {
  if (blocked) {
    return html`<div class="sync"><span class="sync-status">${blocked}</span><button type="button" class="bt p" disabled>Sync now</button></div>`;
  }
  return html`<form class="sync" method="post" action="/sync" data-sync>
<input type="hidden" name="next" value="${next}">
<span class="sync-status" data-sync-status aria-live="polite"></span>
<button type="submit" class="bt p">Sync now</button>
</form>`;
}

const STATES: Record<Run['state'], string> = {
  queued: 'Sync queued. It starts as soon as GitHub has a runner free.',
  running: 'Sync running. This usually takes a few minutes.',
  succeeded: 'Sync finished.',
  failed: 'Sync failed. The previous data is still shown; the Admin page names any App that failed.',
};

export function syncPage(options: {
  user: User;
  next: string;
  run?: Run | null;
  /** Address that reads the status again. */
  refresh?: string;
  problem?: string;
}): SafeHtml {
  const { run, problem } = options;
  const status = problem ?? (run ? STATES[run.state] : 'The sync has not appeared on GitHub yet.');
  return renderLayout({
    title: 'Sync',
    subtitle: 'The sync runs as a GitHub Actions workflow.',
    user: options.user,
    active: null,
    summary: null,
    content: html`<section class="card notice" aria-label="Sync status"><p role="status">${status}</p>
${run && html`<a href="${safeGitHubUrl(run.url)}">View the run on GitHub</a>`}
${options.refresh && html`<a href="${options.refresh}">Refresh</a>`}
<a href="${options.next}">Back</a></section>`,
  });
}
