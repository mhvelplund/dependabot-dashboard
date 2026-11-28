/** Turns a TableQuery into SQL. Identifiers come only from the column registry; request values are always bound. */
import type { D1Database } from '@cloudflare/workers-types';
import { z } from 'zod';
import type { TableSpec } from '../../shared/columns.ts';
import { alertRecordSchema, repoRecordSchema } from '../../shared/records.ts';
import { parseOwn } from '../../shared/validation.ts';
import type { TableQuery } from './params.ts';

export const PAGE_SIZE = 100;

const alertRows = z.array(alertRecordSchema);
const repoRows = z.array(repoRecordSchema);

function conditions(spec: TableSpec, snapshotId: string, query: TableQuery): { where: string; params: unknown[] } {
  const parts = ['snapshot_id = ?'];
  const params: unknown[] = [snapshotId];
  if (spec.id === 'repos') {
    parts.push('total_open > 0');
    if (query.owner) {
      parts.push('owner = ?');
      params.push(query.owner);
    }
  } else {
    parts.push('kind = ?');
    params.push(spec.id);
  }
  for (const column of spec.columns) {
    const filter = query.filters[column.key];
    if (!filter) continue;
    if (filter.type === 'range') {
      const expression = column.type === 'date' ? `substr(${column.sql}, 1, 10)` : column.sql;
      for (const [operator, value] of [['>=', filter.min], ['<=', filter.max]] as const) {
        if (value === undefined) continue;
        parts.push(`${expression} ${operator} ?`);
        params.push(column.type === 'number' ? Number(value) : value);
      }
    } else {
      // One bound JSON array, whatever its length: D1 allows only 100 parameters.
      const list = 'SELECT value FROM json_each(?)';
      parts.push(
        filter.type === 'include'
          ? `${column.sql} IN (${list})`
          : `(${column.sql} IS NULL OR ${column.sql} NOT IN (${list}))`,
      );
      params.push(JSON.stringify(filter.values));
    }
  }
  return { where: parts.join(' AND '), params };
}

function orderBy(spec: TableSpec, query: TableQuery): string {
  const column = spec.columns.find((c) => c.key === query.sort.key);
  let primary = 'total_open';
  if (column) {
    primary = column.sortSql ?? column.sql;
    if (column.type === 'text') primary += ' COLLATE NOCASE';
  }
  const direction = query.sort.dir === 'asc' ? 'ASC' : 'DESC';
  const ties = spec.id === 'repos' ? 'full_name COLLATE NOCASE' : 'repo COLLATE NOCASE, CAST(ref AS INTEGER), ref';
  return `${primary} ${direction} NULLS LAST, ${ties}`;
}

export async function queryRows(
  db: D1Database,
  spec: TableSpec,
  snapshotId: string,
  query: TableQuery,
): Promise<{ rows: Record<string, unknown>[]; total: number; page: number; pages: number }> {
  const table = spec.id === 'repos' ? 'repos' : 'alerts';
  const { where, params } = conditions(spec, snapshotId, query);
  const counted = await db
    .prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`)
    .bind(...params)
    .first<{ n: number }>();
  const total = Number(counted?.n ?? 0);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(query.page, pages);
  const { results } = await db
    .prepare(`SELECT * FROM ${table} WHERE ${where} ORDER BY ${orderBy(spec, query)} LIMIT ? OFFSET ?`)
    .bind(...params, PAGE_SIZE, (page - 1) * PAGE_SIZE)
    .all();
  const rows = parseOwn(spec.id === 'repos' ? repoRows : alertRows, results, 'A stored row');
  return { rows, total, page, pages };
}
