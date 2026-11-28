/** A table header cell: the sort link and the filter popover, as on the Filters board. */
import type { Column, TableSpec } from '../../shared/columns.ts';
import type { Facet } from '../../shared/model.ts';
import { offeredOptions, selectedCount, toSearchParams, type Filter, type TableQuery } from '../table/params.ts';
import { formatDateRange } from './format.ts';
import { html, type SafeHtml } from './html.ts';

/** The address of a table in a given state. */
export function tableUrl(spec: TableSpec, query: TableQuery): string {
  const search = toSearchParams(spec, query).toString();
  return search ? `${spec.path}?${search}` : spec.path;
}

const icon = (size: [number, number], width: number, path: SafeHtml): SafeHtml =>
  html`<svg width="${size[0]}" height="${size[1]}" viewBox="0 0 ${size[0]} ${size[1]}" fill="none" stroke="currentColor" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;

const unsorted = icon([12, 14], 1.6, html`<path d="M3 5.5L6 2.5l3 3"></path><path d="M3 8.5l3 3 3-3"></path>`);
const descending = icon([12, 14], 1.8, html`<path d="M3 8.5l3 3 3-3"></path><path d="M6 2v9"></path>`);
const ascending = icon([12, 14], 1.8, html`<path d="M3 5.5L6 2.5l3 3"></path><path d="M6 3v9"></path>`);
const funnel = icon([16, 16], 1.5, html`<path d="M2 3h12l-4.5 5.5V13l-3-1.5V8.5z"></path>`);

function sortLink(spec: TableSpec, column: Column, query: TableQuery): SafeHtml {
  const active = query.sort.key === column.key;
  // Newest, most severe and highest come first; text starts at A.
  const first = column.type === 'text' ? 'asc' : 'desc';
  const dir = active ? (query.sort.dir === 'asc' ? 'desc' : 'asc') : first;
  const url = tableUrl(spec, { ...query, page: 1, sort: { key: column.key, dir } });
  const arrow = !active ? unsorted : query.sort.dir === 'asc' ? ascending : descending;
  return html`<a class="sort${active && ' active'}" href="${url}" aria-label="Sort by ${column.label}">${column.label}${arrow}</a>`;
}

const SEARCH_HINT = 'Search';

function checklist(column: Column, filter: Filter | undefined, facet: Facet): SafeHtml {
  const options =
    column.type === 'enum' ? offeredOptions(column, facet) : (facet.values ?? []).map((v) => ({ value: v, label: v }));
  const checked = (value: string): boolean => {
    if (!filter || filter.type === 'range') return true;
    return filter.values.includes(value) === (filter.type === 'include');
  };
  const selected = options.filter((o) => checked(o.value)).length;
  const search = column.type === 'text';
  const links = html`<span class="js-only"><button type="button" class="lk" data-select="all">Select all <span data-count>${options.length}</span></button> · <button type="button" class="lk" data-select="none">Clear</button></span>`;
  const status = html`<span data-status="${search ? 'displaying' : 'selected'}" aria-live="polite">${
    search ? `Displaying ${options.length}` : `${selected} selected`
  }</span>`;
  const label = (value: string, text: string): SafeHtml =>
    column.key === 'severity' ? html`<span class="pill sev-${value}">${text}</span>` : html`<span>${text}</span>`;
  return html`<div class="sec">${
    search &&
    html`<input class="in js-only" type="search" data-search aria-label="Search ${column.label} values" placeholder="${SEARCH_HINT}">`
  }<div class="rw">${links}${status}</div>
<ul class="lst${!search && ' all'}">${options.map(
    (o) =>
      html`<li><label><input type="checkbox" name="value" value="${o.value}"${checked(o.value) && ' checked'}>${label(o.value, o.label)}</label></li>`,
  )}</ul></div>`;
}

function range(column: Column, filter: Filter | undefined, facet: Facet): SafeHtml {
  const bounds = filter?.type === 'range' ? filter : undefined;
  const date = column.type === 'date';
  const input = (name: 'min' | 'max'): SafeHtml => {
    const attributes = date
      ? html`type="date"`
      : html`type="number" min="0" step="${column.step ?? 1}" placeholder="${facet[name]}"`;
    return html`<input class="in" ${attributes} name="${name}" value="${bounds?.[name]}">`;
  };
  let hint = 'No values';
  if (facet.min !== undefined && facet.max !== undefined) {
    hint = date
      ? `Dates range from ${formatDateRange(facet.min, facet.max)}`
      : `Values range from ${facet.min} to ${facet.max}`;
  }
  return html`<div class="sec"><div class="rg"><label>From${input('min')}</label><label>To${input('max')}</label></div><div class="rw"><span>${hint}</span></div></div>`;
}

export function headerCell(
  spec: TableSpec,
  column: Column,
  query: TableQuery,
  facet: Facet,
  opts: { alignRight: boolean },
): SafeHtml {
  const filter = query.filters[column.key];
  const count = filter ? selectedCount(filter, facet, column) : 0;
  const isRange = column.type === 'number' || column.type === 'date';
  const sorted = query.sort.key === column.key && (query.sort.dir === 'asc' ? 'ascending' : 'descending');
  const label = `Filter ${column.label}`;
  const panel = `${label} ${isRange ? 'range' : 'values'}`;
  return html`<th scope="col" class="${column.type === 'number' && spec.id === 'repos' && 'num'}"${
    sorted && html` aria-sort="${sorted}"`
  }><div class="th">${sortLink(spec, column, query)}
<details class="fl${filter && ' on'}"><summary aria-label="${label}${filter && html`, ${count} selected`}">${funnel}${
    filter && html`<span class="badge">${count}</span>`
  }</summary>
<form class="fp${opts.alignRight && ' r'}" method="post" action="${tableUrl(spec, query)}" aria-label="${panel}">
<input type="hidden" name="column" value="${column.key}">
${isRange ? range(column, filter, facet) : checklist(column, filter, facet)}
<hr><div class="ft"><button type="reset" class="bt">Cancel</button><button type="submit" class="bt p">OK</button></div>
</form></details></div></th>`;
}
