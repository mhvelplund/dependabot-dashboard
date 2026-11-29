/** Request handlers for the five table pages: render a table, or apply a submitted filter. */
import { PUBLIC_TABLES, type TableSpec } from '../../shared/columns.ts';
import { KINDS, PUBLIC_KINDS } from '../../shared/model.ts';
import { DataError } from '../../shared/validation.ts';
import { redirect } from '../auth/guard.ts';
import { getFacets, getSyncState, type Audience, type SyncState } from '../db/snapshot.ts';
import type { User } from '../db/users.ts';
import type { ViewerContext } from '../router.ts';
import { syncReadiness } from '../sync/readiness.ts';
import { applyFilterForm, parseTableQuery } from '../table/params.ts';
import { queryRows } from '../table/query.ts';
import { alertCell, alertsSubtitle, visitorAlertCell } from './alerts.ts';
import { tableUrl } from './filters.ts';
import { html, pageResponse, type SafeHtml } from './html.ts';
import { renderLayout } from './layout.ts';
import { overviewSubtitle, ownerSelect, repoCell, totalCards } from './overview.ts';
import { syncControl } from './sync.ts';
import { dataTable } from './table.ts';

/** Longest table address we will redirect to; Cloudflare refuses URLs over 16 KB. */
const MAX_URL_LENGTH = 8000;

/** What this viewer reads, and the table as they may see it. A visitor only ever gets the public pair. */
function viewOf(spec: TableSpec, user: User | null): { audience: Audience; spec: TableSpec } {
  if (user) return { audience: 'members', spec };
  const trimmed = PUBLIC_TABLES[spec.id];
  if (!trimmed) throw new Error(`The ${spec.id} table is not public`);
  return { audience: 'public', spec: trimmed };
}

function unreadable(user: User | null): SafeHtml {
  let action = 'Please try again later.';
  if (user) action = user.role === 'admin' ? 'Run a sync to replace it.' : 'Ask an admin to run a sync.';
  return html`<p class="card banner error" role="alert">The stored data cannot be read. ${action}</p>`;
}

function explanation(state: SyncState, user: User | null): SafeHtml | false {
  if (state.unreadable) return unreadable(user);
  if (!state.snapshotId || !state.summary) {
    return html`<p class="card banner">No data yet. Alerts appear after the first sync.</p>`;
  }
  if (state.notice !== 'no-apps') return false;
  if (!user) return html`<p class="card banner">No data to show yet.</p>`;
  const action =
    user.role === 'admin' ? html`Add one in <a href="/admin">Admin</a>, then sync.` : 'Ask an admin to add one.';
  return html`<p class="card banner">No GitHub App is configured. ${action}</p>`;
}

export function showTable(table: TableSpec) {
  return async ({ env, url, user }: ViewerContext): Promise<Response> => {
    const { audience, spec } = viewOf(table, user);
    const state = await getSyncState(env.DB, audience);
    const { summary, snapshotId } = state;
    const note = !user && html`<p class="card banner">Showing public repositories only.</p>`;
    const banner = html`${note}${explanation(state, user)}`;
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
          cell: overview ? repoCell : user ? alertCell : visitorAlertCell,
          empty: overview ? 'No repositories with open alerts' : 'No matching alerts',
        });
        const tooLarge =
          url.searchParams.get('notice') === 'too-large' &&
          html`<p class="card banner" role="alert">Selection too large for a web address. Select fewer values, or exclude values instead.</p>`;
        content = overview
          ? html`${banner}${tooLarge}${totalCards(summary, user ? KINDS : PUBLIC_KINDS)}<section class="card" aria-label="Repositories"><div class="card-head"><h2>Repositories with open alerts</h2>${ownerSelect(summary.owners, query)}</div>${table}</section>`
          : html`${banner}${tooLarge}<section class="card" aria-label="Alerts">${table}</section>`;
      } catch (error) {
        if (!(error instanceof DataError)) throw error;
        console.error(error.message);
        // No table at all: an empty one could be read as "no alerts".
        content = unreadable(user);
      }
    }

    let subtitle = 'Waiting for data.';
    if (summary) {
      subtitle = overview ? overviewSubtitle(summary, audience) : alertsSubtitle(summary, spec, audience);
    }
    const sync =
      user?.role === 'admin'
        ? syncControl(tableUrl(spec, query), await syncReadiness(env, summary))
        : undefined;
    return pageResponse(
      renderLayout({
        title: spec.title,
        user,
        path: url.pathname + url.search,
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

export function applyFilter(table: TableSpec) {
  return async ({ request, env, url, user }: ViewerContext): Promise<Response> => {
    const { audience, spec } = viewOf(table, user);
    const form = new URLSearchParams(await request.text());
    const current = parseTableQuery(spec, url.searchParams);
    const { snapshotId } = await getSyncState(env.DB, audience);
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
