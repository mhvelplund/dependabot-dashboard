import { PUBLIC_TABLES, TABLES } from '../shared/columns.ts';
import { isSameOrigin, requireAdmin, requireUser, requireViewer } from './auth/guard.ts';
import type { User } from './db/users.ts';
import type { Deps, Env } from './env.ts';
import { pageResponse } from './pages/html.ts';
import { messagePage } from './pages/signin.ts';
import { handleAuth } from './auth/oauth.ts';
import {
  postApp,
  postPublicMode,
  postRemoveApp,
  postRemoveUser,
  postRole,
  postUser,
  showAdmin,
} from './pages/admin-actions.ts';
import { applyFilter, showTable } from './pages/dashboard.ts';
import { postSync, showSync, syncStatus } from './sync/routes.ts';

export interface Context {
  request: Request;
  env: Env;
  deps: Deps;
  url: URL;
  params: Record<string, string>;
}
export type UserContext = Context & { user: User };
/** `user` is null for a visitor who is not signed in. */
export type ViewerContext = Context & { user: User | null };

type Method = 'GET' | 'POST';
type Route =
  | { method: Method; pattern: string; access: 'public'; handler: (c: Context) => Promise<Response> }
  | { method: Method; pattern: string; access: 'viewer'; handler: (c: ViewerContext) => Promise<Response> }
  | { method: Method; pattern: string; access: 'user' | 'admin'; handler: (c: UserContext) => Promise<Response> };

const open = (method: Method, pattern: string, handler: (c: Context) => Promise<Response>): Route => ({
  method,
  pattern,
  access: 'public',
  handler,
});
/** For signed-in users, and for visitors while public access is on. */
const forViewers = (method: Method, pattern: string, handler: (c: ViewerContext) => Promise<Response>): Route => ({
  method,
  pattern,
  access: 'viewer',
  handler,
});
const forUsers = (method: Method, pattern: string, handler: (c: UserContext) => Promise<Response>): Route => ({
  method,
  pattern,
  access: 'user',
  handler,
});
const forAdmins = (method: Method, pattern: string, handler: (c: UserContext) => Promise<Response>): Route => ({
  method,
  pattern,
  access: 'admin',
  handler,
});

const ROUTES: Route[] = [
  open('GET', '/api/health', async () => Response.json({ status: 'ok' })),
  ...(['/login', '/auth/login', '/auth/callback'] as const).map((path) =>
    open('GET', path, ({ request, env, deps }) => handleAuth(request, env, deps)),
  ),
  open('POST', '/auth/logout', ({ request, env, deps }) => handleAuth(request, env, deps)),
  ...Object.values(TABLES).flatMap((table) => {
    const access = PUBLIC_TABLES[table.id] ? forViewers : forUsers;
    return [access('GET', table.path, showTable(table)), access('POST', table.path, applyFilter(table))];
  }),
  forAdmins('GET', '/admin', showAdmin),
  forAdmins('POST', '/admin/apps', postApp),
  forAdmins('POST', '/admin/apps/:id/remove', postRemoveApp),
  forAdmins('POST', '/admin/users', postUser),
  forAdmins('POST', '/admin/users/:login/role', postRole),
  forAdmins('POST', '/admin/users/:login/remove', postRemoveUser),
  forAdmins('POST', '/admin/public-mode', postPublicMode),
  forAdmins('POST', '/sync', postSync),
  forAdmins('GET', '/sync', showSync),
  forAdmins('GET', '/sync/status', syncStatus),
];

/**
 * Every route that needs a signed-in user unless public access opens it (`viewer`), for tests that check none is left
 * open.
 */
export const PRIVATE_ROUTES = ROUTES.filter((r) => r.access !== 'public').map(({ method, pattern, access }) => ({
  method,
  pattern,
  access,
}));

function match(pattern: string, path: string): Record<string, string> | null {
  const expected = pattern.split('/');
  const actual = path.split('/');
  if (expected.length !== actual.length) return null;
  const params: Record<string, string> = {};
  for (const [i, part] of expected.entries()) {
    if (!part.startsWith(':')) {
      if (part !== actual[i]) return null;
    } else {
      try {
        params[part.slice(1)] = decodeURIComponent(actual[i]!);
      } catch {
        return null;
      }
      if (!params[part.slice(1)]) return null;
    }
  }
  return params;
}

async function route(request: Request, env: Env, deps: Deps): Promise<Response> {
  const url = new URL(request.url);
  const method = request.method === 'HEAD' ? 'GET' : request.method;
  const candidates = ROUTES.flatMap((r) => {
    const params = match(r.pattern, url.pathname);
    return params ? [{ route: r, params }] : [];
  });
  if (candidates.length === 0) {
    return pageResponse(messagePage('Page not found', 'There is nothing at this address.'), 404);
  }
  const found = candidates.find((c) => c.route.method === method);
  if (!found) return pageResponse(messagePage('Method not allowed', 'This address does not accept that request.'), 405);

  // Checked before anything touches the database, so a cross-site request never does.
  if (method !== 'GET' && !isSameOrigin(request)) {
    return pageResponse(messagePage('Request refused', 'The request did not come from this site.'), 403);
  }

  const context: Context = { request, env, deps, url, params: found.params };
  if (found.route.access === 'public') return found.route.handler(context);
  if (found.route.access === 'viewer') {
    const viewer = await requireViewer(request, env, deps);
    return viewer instanceof Response ? viewer : found.route.handler({ ...context, user: viewer });
  }
  const guard = found.route.access === 'admin' ? requireAdmin : requireUser;
  const user = await guard(request, env, deps);
  return user instanceof Response ? user : found.route.handler({ ...context, user });
}

const defaultDeps: Deps = {
  // Wrapped: calling the global fetch as a method of another object throws in Workers.
  fetch: (input, init) => fetch(input, init),
  now: () => new Date(),
};

export async function handle(request: Request, env: Env, deps: Deps = defaultDeps): Promise<Response> {
  try {
    return await route(request, env, deps);
  } catch (error) {
    console.error('Request failed:', error instanceof Error ? `${error.name}: ${error.message}` : 'unknown error');
    return pageResponse(messagePage('Something went wrong', 'The request could not be completed.'), 500);
  }
}
