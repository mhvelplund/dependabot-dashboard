/**
 * Real-SQL stand-in for D1 backed by an in-memory node:sqlite database with every migration applied in name order.
 * Implements only what the app uses: prepare().bind().all()/first()/run() and batch().
 * Ported from spyo-map.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { D1Database } from '@cloudflare/workers-types';
import { d1Client, type SqlClient } from '../../src/shared/sql.ts';

const MIGRATIONS = new URL('../../migrations/', import.meta.url);

export function testDb(): { d1: D1Database; sql: SqlClient; raw: DatabaseSync } {
  const raw = new DatabaseSync(':memory:');
  for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()) {
    raw.exec(readFileSync(new URL(file, MIGRATIONS), 'utf8'));
  }
  // node:sqlite rows have no prototype; D1 returns plain objects.
  const plain = (row: unknown) => ({ ...(row as Record<string, unknown>) });

  function prepare(sql: string) {
    let params: SQLInputValue[] = [];
    const statement = {
      bind(...values: unknown[]) {
        params = values as SQLInputValue[];
        return statement;
      },
      all: async () => ({ success: true, results: raw.prepare(sql).all(...params).map(plain) }),
      first: async () => {
        const row = raw.prepare(sql).get(...params);
        return row === undefined ? null : plain(row);
      },
      run: async () => {
        const result = raw.prepare(sql).run(...params);
        return { success: true, meta: { changes: Number(result.changes) } };
      },
    };
    return statement;
  }

  const d1 = {
    prepare,
    async batch(statements: Array<{ run: () => Promise<unknown> }>) {
      raw.exec('BEGIN');
      try {
        const results = [];
        for (const s of statements) results.push(await s.run());
        raw.exec('COMMIT');
        return results;
      } catch (error) {
        raw.exec('ROLLBACK');
        throw error;
      }
    },
  } as unknown as D1Database;

  return { d1, sql: d1Client(d1), raw };
}
