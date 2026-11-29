import { REPO_COUNT_COLUMNS, TABLES, type Column } from '../../shared/columns.ts';
import { KINDS, PUBLIC_KINDS, type Kind, type Summary } from '../../shared/model.ts';
import type { Audience } from '../db/snapshot.ts';
import { toSearchParams, type TableQuery } from '../table/params.ts';
import { tableUrl } from './filters.ts';
import { listWords } from './format.ts';
import { html, safeGitHubUrl, type SafeHtml } from './html.ts';

const CARD_TITLES: Record<Kind, string> = {
  advisory: 'Security advisories',
  dependabot: 'Dependabot alerts',
  code_scanning: 'Code scanning alerts',
  secret_scanning: 'Secret scanning alerts',
};

export function overviewSubtitle(summary: Summary, audience: Audience): string {
  const open = audience === 'public';
  const issues = open ? listWords(PUBLIC_KINDS.map((kind) => CARD_TITLES[kind])) : 'security issues';
  const repos = `${open ? 'public ' : ''}${summary.repoCount === 1 ? 'repository' : 'repositories'}`;
  const owners = summary.owners.length ? ` in ${listWords(summary.owners)}` : '';
  return `Open ${issues} across ${summary.repoCount} ${repos}${owners}.`;
}

export function totalCards(summary: Summary, kinds: readonly Kind[]): SafeHtml {
  const card = (kind: Kind): SafeHtml => {
    const totals = summary.totals[kind];
    let detail = `${totals.critical} critical · ${totals.high} high`;
    if (kind === 'secret_scanning') detail = `${totals.active} valid ${totals.active === 1 ? 'secret' : 'secrets'}`;
    if (!totals.available) detail = 'Not enabled';
    return html`<a class="card total" href="${TABLES[kind].path}"><span class="label">${CARD_TITLES[kind]}</span><span class="value">${
      totals.available ? totals.open : '—'
    }</span><span class="detail${!totals.available && ' off'}">${detail}</span></a>`;
  };
  return html`<section class="totals" aria-label="Totals">${kinds.map(card)}</section>`;
}

/** A GET form, so choosing an owner is just another bookmarkable URL. It keeps the sort and column filters. */
export function ownerSelect(owners: string[], query: TableQuery): SafeHtml {
  const kept = toSearchParams(TABLES.repos, { ...query, owner: undefined, page: 1 });
  return html`<form class="owner" method="get" action="/" data-autosubmit>${[...kept].map(
    ([name, value]) => html`<input type="hidden" name="${name}" value="${value}">`,
  )}<label>Owner<select name="owner" class="in"><option value="">All owners</option>${owners.map(
    (owner) => html`<option value="${owner}"${owner === query.owner && ' selected'}>${owner}</option>`,
  )}</select></label><button type="submit" class="bt nojs-only">Apply</button></form>`;
}

/** A count that leads to the alerts behind it: the kind's table, filtered to one repository. */
function countLink(kind: Kind, repo: string, count: unknown): SafeHtml {
  const spec = TABLES[kind];
  const url = tableUrl(spec, {
    sort: spec.defaultSort,
    page: 1,
    filters: { repo: { type: 'include', values: [repo] } },
  });
  return html`<a href="${url}" aria-label="${CARD_TITLES[kind]} in ${repo}: ${count}">${count}</a>`;
}

export function repoCell(column: Column, row: Record<string, unknown>): SafeHtml {
  if (column.key === 'repo') {
    return html`<td><a class="strong" href="${safeGitHubUrl(String(row.url))}">${row.full_name}</a></td>`;
  }
  if (column.key === 'visibility') {
    const label = column.options?.find((o) => o.value === row.visibility)?.label ?? row.visibility;
    return html`<td><span class="pill plain">${label}</span></td>`;
  }
  const value = row[column.sql];
  if (value === null) {
    return html`<td class="num muted"><span title="Not enabled">—</span><span class="sr">Not enabled</span></td>`;
  }
  const kind = KINDS.find((k) => REPO_COUNT_COLUMNS[k] === column.sql);
  // Nothing to show behind a zero.
  const link = kind && Number(value) > 0 && countLink(kind, String(row.full_name), value);
  return html`<td class="num">${link || value}</td>`;
}
