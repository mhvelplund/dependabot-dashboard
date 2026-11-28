/** D1 over Cloudflare's HTTP API, for the sync job. Ported from spyo-map. */
import type { SqlClient } from '../shared/sql.ts';
import type { Config } from './config.ts';
import { SafeError } from './errors.ts';

interface D1Response {
  success?: boolean;
  errors?: Array<{ code: number; message: string }>;
  result?: Array<{ results?: Array<Record<string, unknown>> }>;
}

export function createD1Client(config: Config, fetchFn: typeof fetch): SqlClient {
  const url =
    `https://api.cloudflare.com/client/v4/accounts/${config.cloudflareAccountId}` +
    `/d1/database/${config.d1DatabaseId}/query`;

  return {
    async query(sql, params = []) {
      const response = await fetchFn(url, {
        method: 'POST',
        headers: { authorization: `Bearer ${config.cloudflareApiToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ sql, params }),
      });
      const body = (await response.json().catch(() => null)) as D1Response | null;
      if (!body?.success) {
        // D1's messages name tables and constraints, never bound values.
        const reason = body?.errors?.map((e) => e.message).join('; ');
        throw new SafeError(`D1 query failed: ${reason || `HTTP ${response.status}`}`);
      }
      return body.result?.[0]?.results ?? [];
    },
  };
}
