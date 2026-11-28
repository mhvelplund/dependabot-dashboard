/**
 * Sort, filter and page state lives in the query string:
 * `sort`, `dir`, `page`, `owner` (overview), `<key>=v` (only these), `<key>.not=v` (all but these),
 * `<key>.min` and `<key>.max`. Anything unrecognised is ignored, so stale bookmarks keep working.
 */
import type { Column, Option, TableSpec } from '../../shared/columns.ts';
import type { Facet } from '../../shared/model.ts';

export type Filter =
  | { type: 'include' | 'exclude'; values: string[] }
  | { type: 'range'; min?: string; max?: string };

export interface TableQuery {
  sort: { key: string; dir: 'asc' | 'desc' };
  page: number;
  owner?: string;
  filters: Record<string, Filter>;
}

/** The enum options a filter offers: optional ones only when the data has them. */
export function offeredOptions(column: Column, facet: Facet): Option[] {
  return (column.options ?? []).filter((o) => !o.optional || (facet.values ?? []).includes(o.value));
}

/** Everything a checklist filter can select. */
function universe(column: Column, facet: Facet): string[] {
  return column.type === 'enum' ? offeredOptions(column, facet).map((o) => o.value) : (facet.values ?? []);
}

function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

function bound(column: Column, value: string | null): string | undefined {
  const text = value?.trim();
  if (!text) return undefined;
  const valid = column.type === 'number' ? Number.isFinite(Number(text)) : isDay(text);
  return valid ? text : undefined;
}

function range(column: Column, min: string | null, max: string | null): Filter | undefined {
  const low = bound(column, min);
  const high = bound(column, max);
  if (low === undefined && high === undefined) return undefined;
  return { type: 'range', ...(low !== undefined && { min: low }), ...(high !== undefined && { max: high }) };
}

function columnFilter(column: Column, params: URLSearchParams): Filter | undefined {
  const { key } = column;
  if (column.type === 'number' || column.type === 'date') {
    return range(column, params.get(`${key}.min`), params.get(`${key}.max`));
  }
  const values = (name: string) => {
    const allowed = column.options?.map((o) => o.value);
    return [...new Set(params.getAll(name))].filter((v) => v !== '' && (!allowed || allowed.includes(v)));
  };
  const included = values(key);
  if (included.length > 0) return { type: 'include', values: included };
  const excluded = values(`${key}.not`);
  return excluded.length > 0 ? { type: 'exclude', values: excluded } : undefined;
}

export function parseTableQuery(spec: TableSpec, params: URLSearchParams): TableQuery {
  const requested = params.get('sort');
  const known = requested === spec.defaultSort.key || spec.columns.some((c) => c.key === requested);
  const key = requested !== null && known ? requested : spec.defaultSort.key;
  const fallback = key === spec.defaultSort.key ? spec.defaultSort.dir : 'asc';
  const dir = params.get('dir');
  const page = params.get('page') ?? '';

  const query: TableQuery = {
    sort: { key, dir: dir === 'asc' || dir === 'desc' ? dir : fallback },
    page: /^\d+$/.test(page) && Number(page) >= 1 ? Number(page) : 1,
    filters: {},
  };
  const owner = params.get('owner');
  if (spec.id === 'repos' && owner) query.owner = owner;
  for (const column of spec.columns) {
    const filter = columnFilter(column, params);
    if (filter) query.filters[column.key] = filter;
  }
  return query;
}

/** The canonical query string: defaults are left out and columns come in table order. */
export function toSearchParams(spec: TableSpec, query: TableQuery): URLSearchParams {
  const params = new URLSearchParams();
  if (query.owner) params.set('owner', query.owner);
  if (query.sort.key !== spec.defaultSort.key || query.sort.dir !== spec.defaultSort.dir) {
    params.set('sort', query.sort.key);
    params.set('dir', query.sort.dir);
  }
  for (const { key } of spec.columns) {
    const filter = query.filters[key];
    if (!filter) continue;
    if (filter.type === 'range') {
      if (filter.min !== undefined) params.set(`${key}.min`, filter.min);
      if (filter.max !== undefined) params.set(`${key}.max`, filter.max);
    } else {
      const name = filter.type === 'include' ? key : `${key}.not`;
      for (const value of filter.values) params.append(name, value);
    }
  }
  if (query.page > 1) params.set('page', String(query.page));
  return params;
}

/** Forms submit line breaks as CRLF. */
const lines = (value: string): string => value.replace(/\r\n/g, '\n');

/**
 * Applies a submitted filter popover (`column` plus checked `value`s, or `min` and `max`) to the current query.
 * A checklist is stored as whichever is shorter: the checked values or the unchecked ones.
 */
export function applyFilterForm(spec: TableSpec, current: TableQuery, form: URLSearchParams, facet: Facet): TableQuery {
  const column = spec.columns.find((c) => c.key === form.get('column'));
  if (!column) return current;

  let filter: Filter | undefined;
  if (column.type === 'number' || column.type === 'date') {
    filter = range(column, form.get('min'), form.get('max'));
  } else {
    const checked = new Set(form.getAll('value').map(lines));
    const all = universe(column, facet);
    const selected = all.filter((v) => checked.has(lines(v)));
    const unselected = all.filter((v) => !checked.has(lines(v)));
    // Everything or nothing checked means no filter.
    if (selected.length > 0 && unselected.length > 0) {
      filter =
        selected.length <= unselected.length
          ? { type: 'include', values: selected }
          : { type: 'exclude', values: unselected };
    }
  }

  const filters = { ...current.filters };
  if (filter) filters[column.key] = filter;
  else delete filters[column.key];
  return { ...current, page: 1, filters };
}

/** The number on a funnel badge: selected values, or 1 for a range. */
export function selectedCount(filter: Filter, facet: Facet, column: Column): number {
  if (filter.type === 'range') return 1;
  if (filter.type === 'include') return filter.values.length;
  return universe(column, facet).filter((v) => !filter.values.includes(v)).length;
}
