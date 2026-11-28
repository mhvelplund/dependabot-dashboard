import type { D1Database } from '@cloudflare/workers-types';

/** The one thing publishing needs: run a statement with `?` parameters. Backed by a D1 binding or the HTTP API. */
export interface SqlClient {
  query(sql: string, params?: unknown[]): Promise<Record<string, unknown>[]>;
}

export function d1Client(db: D1Database): SqlClient {
  return {
    async query(sql, params = []) {
      const { results } = await db.prepare(sql).bind(...params).all<Record<string, unknown>>();
      return results ?? [];
    },
  };
}
