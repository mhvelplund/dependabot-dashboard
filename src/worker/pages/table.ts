/** The parts every data table shares: the scroll box, header row, empty row and pager. */
import type { Column, TableSpec } from '../../shared/columns.ts';
import type { Facet } from '../../shared/model.ts';
import { PAGE_SIZE } from '../table/query.ts';
import type { TableQuery } from '../table/params.ts';
import { headerCell, tableUrl } from './filters.ts';
import { html, type SafeHtml } from './html.ts';

export interface TableData {
  rows: Record<string, unknown>[];
  total: number;
  page: number;
  pages: number;
}

export function dataTable(options: {
  spec: TableSpec;
  query: TableQuery;
  facets: Record<string, Facet>;
  data: TableData;
  cell: (column: Column, row: Record<string, unknown>) => SafeHtml;
  empty: string;
}): SafeHtml {
  const { spec, query, facets, data, cell } = options;
  const body = data.rows.length
    ? data.rows.map((row) => html`<tr>${spec.columns.map((column) => cell(column, row))}</tr>`)
    : html`<tr><td class="empty" colspan="${spec.columns.length}">${options.empty}</td></tr>`;
  return html`<div class="table-box"><table class="data t-${spec.id}"><thead><tr>${spec.columns.map((column, i) =>
    headerCell(spec, column, query, facets[column.key] ?? {}, { alignRight: i >= spec.columns.length / 2 }),
  )}</tr></thead><tbody>${body}</tbody></table></div>${pager(spec, query, data)}`;
}

function pager(spec: TableSpec, query: TableQuery, data: TableData): SafeHtml {
  const filtered = Object.keys(query.filters).length > 0;
  const first = data.total === 0 ? 0 : (data.page - 1) * PAGE_SIZE + 1;
  const last = (data.page - 1) * PAGE_SIZE + data.rows.length;
  const link = (page: number, rel: string, text: string) =>
    html`<a href="${tableUrl(spec, { ...query, page })}" rel="${rel}">${text}</a>`;
  return html`<div class="pager"><span>Showing ${first}–${last} of ${data.total}</span><span class="moves">${
    filtered && html`<a href="${tableUrl(spec, { ...query, page: 1, filters: {} })}">Clear all filters</a>`
  }${data.page > 1 && link(data.page - 1, 'prev', 'Previous')}${
    data.page < data.pages && link(data.page + 1, 'next', 'Next')
  }</span></div>`;
}
