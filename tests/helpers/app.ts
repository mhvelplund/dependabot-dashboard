/** Drives the Worker's request handler against an in-memory database holding the mockup data. */
import type { Fetcher } from '@cloudflare/workers-types';
import { publishSnapshot } from '../../src/shared/publish.ts';
import { buildSnapshot } from '../../src/shared/snapshot.ts';
import type { RepoResult } from '../../src/shared/model.ts';
import { SESSION_COOKIE, signSession } from '../../src/worker/auth/session.ts';
import type { Deps, Env } from '../../src/worker/env.ts';
import { handle } from '../../src/worker/router.ts';
import { mockupResults } from '../../fixtures/mockup.ts';
import { testDb } from './db.ts';

export const ORIGIN = 'https://dash.example';
export const NOW = new Date('2026-11-28T08:00:00Z');
export const SESSION_SECRET = 's'.repeat(40);
export const CREDENTIALS_KEY = Buffer.alloc(32, 7).toString('base64');

const USER_IDS = { admin: 1, member: 2 } as const;
type As = keyof typeof USER_IDS;

export interface GetOptions {
  as?: As;
  headers?: Record<string, string>;
}

export async function testApp(
  options: { env?: Partial<Env>; fetch?: typeof fetch; results?: RepoResult[] | null } = {},
) {
  const db = testDb();
  if (options.results !== null) {
    await publishSnapshot(db.sql, buildSnapshot(options.results ?? mockupResults()), {
      id: 'test',
      syncedAt: '2026-11-28T06:10:00Z',
    });
  }
  for (const [login, role, id] of [['admin1', 'admin', 1], ['member1', 'member', 2]] as const) {
    await db.sql.query('INSERT INTO users (login, role, github_id, added_at, added_by) VALUES (?, ?, ?, ?, ?)', [
      login,
      role,
      id,
      '2026-11-28T00:00:00Z',
      'test',
    ]);
  }
  const env: Env = {
    DB: db.d1,
    ASSETS: { fetch: async () => new Response('', { status: 404 }) } as unknown as Fetcher,
    GITHUB_CLIENT_ID: 'client-id',
    GITHUB_CLIENT_SECRET: 'client-secret',
    SESSION_SECRET,
    CREDENTIALS_KEY,
    BOOTSTRAP_ADMIN: '',
    SYNC_REPOSITORY: 'sample-user/dashboard',
    ...options.env,
  };
  const deps: Deps = {
    fetch:
      options.fetch ??
      (async () => {
        throw new Error('unexpected outgoing request');
      }),
    now: () => NOW,
  };

  async function cookie(as: As): Promise<string> {
    const token = await signSession({ githubId: USER_IDS[as], exp: NOW.getTime() / 1000 + 600 }, SESSION_SECRET);
    return `${SESSION_COOKIE}=${token}`;
  }

  async function send(path: string, init: RequestInit, as?: As): Promise<Response> {
    const headers = new Headers(init.headers);
    if (as) headers.set('cookie', await cookie(as));
    return handle(new Request(ORIGIN + path, { ...init, headers }), env, deps);
  }

  return {
    env,
    db,
    deps,
    cookie,
    send,
    get: (path: string, opts: GetOptions = {}) => send(path, { headers: opts.headers }, opts.as),
    post: (
      path: string,
      fields: Record<string, string> | Array<[string, string]> = {},
      opts: GetOptions & { origin?: string | null } = {},
    ) => {
      const origin = opts.origin === undefined ? ORIGIN : opts.origin;
      return send(
        path,
        {
          method: 'POST',
          body: new URLSearchParams(fields).toString(),
          headers: {
            'content-type': 'application/x-www-form-urlencoded',
            ...(origin !== null && { origin }),
            ...opts.headers,
          },
        },
        opts.as,
      );
    },
  };
}
