/** Request handlers for the five table pages: render a table, or apply a submitted filter. */
import type { TableSpec } from '../../shared/columns.ts';
import { DataError } from '../../shared/validation.ts';
import { redirect } from '../auth/guard.ts';
import { getFacets, getSyncState, type SyncState } from '../db/snapshot.ts';
import type { User } from '../db/users.ts';
import type { UserContext } from '../router.ts';
import { syncReadiness } from '../sync/readiness.ts';
import { applyFilterForm, parseTableQuery } from '../table/params.ts';
import { queryRows } from '../table/query.ts';
import { alertCell, alertsSubtitle } from './alerts.ts';
import { tableUrl } from './filters.ts';
import { html, pageResponse, type SafeHtml } from './html.ts';
import { renderLayout } from './layout.ts';
import { overviewSubtitle, ownerSelect, repoCell, totalCards } from './overview.ts';
import { syncControl } from './sync.ts';
import { dataTable } from './table.ts';

/** Longest table address we will redirect to; Cloudflare refuses URLs over 16 KB. */
const MAX_URL_LENGTH = 8000;

function unreadable(user: User): SafeHtml {
  const action = user.role === 'admin' ? 'Run a sync to replace it.' : 'Ask an admin to run a sync.';
  return html`<p class="card banner error" role="alert">The stored data cannot be read. ${action}</p>`;
}

function explanation(state: SyncState, user: User): SafeHtml | false {
  if (state.unreadable) return unreadable(user);
  if (!state.snapshotId || !state.summary) {
    return html`<p class="card banner">No data yet. Alerts appear after the first sync.</p>`;
  }
  if (state.notice !== 'no-apps') return false;
  const action =
    user.role === 'admin' ? html`Add one in <a href="/admin">Admin</a>, then sync.` : 'Ask an admin to add one.';
  return html`<p class="card banner">No GitHub App is configured. ${action}</p>`;
}

export function showTable(spec: TableSpec) {
  return async ({ env, url, user }: UserContext): Promise<Response> => {
    const state = await getSyncState(env.DB, 'members');
    const { summary, snapshotId } = state;
    const banner = explanation(state, user);
    const query = parseTableQuery(spec, url.searchParams);
    const overview = spec.id === 'repos';

    let content = html`${banner}`;
    if (snapshotId && summary) {
      try {
        const facets = await getFacets(env.DB, snapshotId, spec.id);
        const data = await queryRows(env.DB, spec, snapshotId, query);
        const table = dataTable({
          spec,
          query,
          facets,
          data,
          cell: overview ? repoCell : alertCell,
          empty: overview ? 'No repositories with open alerts' : 'No matching alerts',
        });
        const tooLarge =
          url.searchParams.get('notice') === 'too-large' &&
          html`<p class="card banner" role="alert">Selection too large for a web address. Select fewer values, or exclude values instead.</p>`;
        content = overview
          ? html`${banner}${tooLarge}${totalCards(summary)}<section class="card" aria-label="Repositories"><div class="card-head"><h2>Repositories with open alerts</h2>${ownerSelect(summary.owners, query)}</div>${table}</section>`
          : html`${banner}${tooLarge}<section class="card" aria-label="Alerts">${table}</section>`;
      } catch (error) {
        if (!(error instanceof DataError)) throw error;
        console.error(error.message);
        // No table at all: an empty one could be read as "no alerts".
        content = unreadable(user);
      }
    }

    let subtitle = 'Waiting for data.';
    if (summary) subtitle = overview ? overviewSubtitle(summary) : alertsSubtitle(summary, spec);
    const sync =
      user.role === 'admin'
        ? syncControl(tableUrl(spec, query), await syncReadiness(env, summary))
        : undefined;
    return pageResponse(
      renderLayout({
        title: spec.title,
        user,
        active: spec.id,
        summary,
        subtitle,
        syncedAt: state.syncedAt,
        content,
        headerExtra: sync,
      }),
    );
  };
}

export function applyFilter(spec: TableSpec) {
  return async ({ request, env, url }: UserContext): Promise<Response> => {
    const form = new URLSearchParams(await request.text());
    const current = parseTableQuery(spec, url.searchParams);
    const { snapshotId } = await getSyncState(env.DB, 'members');
    if (!snapshotId) return redirect(tableUrl(spec, current), 303);

    let facets;
    try {
      facets = await getFacets(env.DB, snapshotId, spec.id);
    } catch (error) {
      if (!(error instanceof DataError)) throw error;
      // The page explains the problem.
      return redirect(tableUrl(spec, current), 303);
    }
    const next = tableUrl(spec, applyFilterForm(spec, current, form, facets[form.get('column') ?? ''] ?? {}));
    if (next.length <= MAX_URL_LENGTH) return redirect(next, 303);
    const previous = tableUrl(spec, current);
    return redirect(`${previous}${previous.includes('?') ? '&' : '?'}notice=too-large`, 303);
  };
}
