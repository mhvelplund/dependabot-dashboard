/** Request handlers for Admin. The router has already required an admin and a same-origin request. */
import { redirect } from '../auth/guard.ts';
import { listApps, removeApp, saveApp } from '../db/apps.ts';
import { getPublicMode, setPublicMode } from '../db/settings.ts';
import { getSyncState } from '../db/snapshot.ts';
import { addUser, listUsers, removeUser, setRole, type Role } from '../db/users.ts';
import type { UserContext } from '../router.ts';
import { adminPage } from './admin.ts';
import { pageResponse } from './html.ts';

const done = (code: string): Response => redirect(`/admin?msg=${code}`, 303);
const formOf = async (request: Request) => new URLSearchParams(await request.text());
const asRole = (value: string | null): Role | null => (value === 'admin' || value === 'member' ? value : null);

export async function showAdmin({ env, url, user }: UserContext): Promise<Response> {
  const [apps, users, { summary }, visitors, publicMode] = await Promise.all([
    listApps(env.DB),
    listUsers(env.DB),
    getSyncState(env.DB, 'members'),
    getSyncState(env.DB, 'public'),
    getPublicMode(env.DB),
  ]);
  const publicAccess = { on: publicMode, hasData: visitors.snapshotId !== null };
  return pageResponse(
    adminPage({ user, apps, users, summary, publicAccess, message: url.searchParams.get('msg') }),
  );
}

export async function postApp({ request, env, deps, user }: UserContext): Promise<Response> {
  const form = await formOf(request);
  const result = await saveApp(
    env.DB,
    env.CREDENTIALS_KEY,
    { appId: form.get('app_id') ?? '', pem: form.get('private_key') ?? '', savedBy: user.login },
    deps.now(),
  );
  const saved = result === 'added' || result === 'replaced' || result === 'kept';
  return done(saved ? `app-${result}` : result);
}

export async function postRemoveApp({ env, params }: UserContext): Promise<Response> {
  const appId = Number(params.id);
  if (!Number.isSafeInteger(appId)) return done('bad-app-id');
  await removeApp(env.DB, appId);
  return done('app-removed');
}

export async function postUser({ request, env, deps, user }: UserContext): Promise<Response> {
  const form = await formOf(request);
  const role = asRole(form.get('role'));
  if (!role) return done('user-invalid');
  const result = await addUser(env.DB, (form.get('username') ?? '').trim(), role, user.login, deps.now());
  return done(`user-${result}`);
}

export async function postRole({ request, env, user, params }: UserContext): Promise<Response> {
  const role = asRole((await formOf(request)).get('role'));
  if (!role) return done('user-invalid');
  return done((await setRole(env.DB, user.login, params.login!, role)) ? 'role-changed' : 'refused');
}

export async function postRemoveUser({ env, user, params }: UserContext): Promise<Response> {
  return done((await removeUser(env.DB, user.login, params.login!)) ? 'user-removed' : 'refused');
}

export async function postPublicMode({ request, env }: UserContext): Promise<Response> {
  const choice = (await formOf(request)).get('public');
  if (choice !== 'on' && choice !== 'off') return done('public-invalid');
  await setPublicMode(env.DB, choice === 'on');
  return done(`public-${choice}`);
}
