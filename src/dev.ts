/**
 * Local development entry point (`npm run dev`). It adds sign-in and sample data without GitHub, on localhost only.
 * The deployed Worker's entry is src/worker/index.ts, so none of this is part of it.
 */
import { chooseOutcome, fakeActions } from './dev-actions.ts';
import type { RepoResult } from './shared/model.ts';
import { publishSnapshot } from './shared/publish.ts';
import { buildSnapshot } from './shared/snapshot.ts';
import { d1Client } from './shared/sql.ts';
import { serializeCookie } from './worker/auth/cookies.ts';
import { SESSION_COOKIE, SESSION_TTL_SECONDS, signSession } from './worker/auth/session.ts';
import { redirect } from './worker/auth/guard.ts';
import type { Env } from './worker/env.ts';
import { handle } from './worker/router.ts';
import { largeResults } from '../fixtures/large.ts';
import { mockupResults } from '../fixtures/mockup.ts';

const isLocal = (url: URL): boolean => url.hostname === 'localhost' || url.hostname === '127.0.0.1';

/** A stable made-up account id for a username. */
const fakeId = (login: string): number =>
  [...login.toLowerCase()].reduce((hash, c) => (hash * 31 + c.charCodeAt(0)) % 1_000_000_007, 7);

async function signIn(url: URL, env: Env): Promise<Response> {
  const login = url.searchParams.get('user') ?? 'dev-admin';
  const role = url.searchParams.get('role') === 'member' ? 'member' : 'admin';
  await env.DB.prepare(
    'INSERT INTO users (login, role, github_id, added_at, added_by) VALUES (?, ?, ?, ?, ?) ' +
      'ON CONFLICT(login) DO UPDATE SET role = excluded.role, github_id = excluded.github_id',
  )
    .bind(login, role, fakeId(login), new Date().toISOString(), 'dev')
    .run();
  const token = await signSession(
    { githubId: fakeId(login), exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS },
    env.SESSION_SECRET,
  );
  const cookie = serializeCookie(SESSION_COOKIE, token, { maxAge: SESSION_TTL_SECONDS, path: '/' });
  return redirect('/', 302, [cookie]);
}

const publish = (env: Env, results: RepoResult[]) =>
  publishSnapshot(d1Client(env.DB), buildSnapshot(results), {
    id: crypto.randomUUID(),
    syncedAt: new Date().toISOString(),
  });

async function seed(url: URL, env: Env): Promise<Response> {
  await publish(env, url.searchParams.get('set') === 'large' ? largeResults() : mockupResults());
  return redirect('/');
}

/** Without a real dispatch token, "Sync now" drives the pretend Actions API. */
function handleLocally(request: Request, env: Env): Promise<Response> {
  if (env.DISPATCH_TOKEN) return handle(request, env);
  return handle(
    request,
    { ...env, DISPATCH_TOKEN: 'dev', SYNC_REPOSITORY: env.SYNC_REPOSITORY || 'dev/dashboard' },
    { fetch: fakeActions(() => publish(env, mockupResults())), now: () => new Date() },
  );
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (isLocal(url) && url.pathname === '/dev/login') return signIn(url, env);
    if (isLocal(url) && url.pathname === '/dev/seed') return seed(url, env);
    if (isLocal(url) && url.pathname === '/dev/sync') {
      chooseOutcome(url.searchParams.get('outcome'));
      return redirect('/');
    }
    return isLocal(url) ? handleLocally(request, env) : handle(request, env);
  },
};
