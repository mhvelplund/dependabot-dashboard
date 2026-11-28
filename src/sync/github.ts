/**
 * The little of GitHub's API the sync needs, as a GitHub App: sign a JWT, mint an installation token, then read REST
 * (with Link pagination) and GraphQL. Waits out rate limits and retries server errors.
 */
import { createSign } from 'node:crypto';

const API = 'https://api.github.com';
const API_VERSION = '2026-03-10';
/** Attempts after the first one, separately for rate limits and for server or network errors. */
const RETRIES = 3;
/** A limit that lasts longer than this fails the run; the next run picks it up. */
const MAX_WAIT_MS = 15 * 60 * 1000;

export class GitHubError extends Error {
  /** HTTP status; 0 when no response arrived. */
  status: number;
  /** GitHub's explanation. May name repositories, so it is stored for admins but never logged. */
  detail: string;
  constructor(status: number, detail: string) {
    super(`HTTP ${status}: ${detail}`);
    this.name = 'GitHubError';
    this.status = status;
    this.detail = detail;
  }
}

export interface Net {
  fetch: typeof fetch;
  sleep: (ms: number) => Promise<void>;
  now: () => Date;
}

export interface GitHubClient {
  get<T>(path: string): Promise<T>;
  post<T>(path: string, body?: unknown): Promise<T>;
  /** Follows `Link: rel=next`. `key` names the array when the response wraps it. */
  paginate<T>(path: string, key?: string): Promise<T[]>;
  graphql<T>(query: string, variables: Record<string, unknown>): Promise<T>;
}

export function appJwt(appId: number, pem: string, now: Date): string {
  const seconds = Math.floor(now.getTime() / 1000);
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  // Backdated a minute for clock drift; GitHub allows at most ten.
  const body = `${encode({ alg: 'RS256', typ: 'JWT' })}.${encode({ iat: seconds - 60, exp: seconds + 540, iss: String(appId) })}`;
  return `${body}.${createSign('RSA-SHA256').update(body).sign(pem, 'base64url')}`;
}

/** How long to wait before retrying a rate-limited response, or null if it was not rate limited. */
function rateLimitWait(response: Response, detail: string, limited: boolean, now: Date): number | null {
  const { status, headers } = response;
  const retryAfter = headers.get('retry-after');
  const exhausted = headers.get('x-ratelimit-remaining') === '0';
  const refused = status === 429 || (status === 403 && (retryAfter !== null || exhausted || /rate limit/i.test(detail)));
  if (!refused && !limited) return null;
  if (retryAfter !== null) return Number(retryAfter) * 1000;
  const reset = Number(headers.get('x-ratelimit-reset'));
  if (exhausted && reset) return Math.max(0, reset * 1000 - now.getTime()) + 1000;
  return 60_000;
}

interface Reply {
  body: unknown;
  headers: Headers;
}

function nextPage(headers: Headers): string | null {
  return /<([^>]*)>;\s*rel="next"/.exec(headers.get('link') ?? '')?.[1] ?? null;
}

export function createClient(token: string, net: Net): GitHubClient {
  async function request(method: 'GET' | 'POST', target: string, payload?: unknown): Promise<Reply> {
    const url = new URL(target, API);
    // The token must never be sent anywhere else, whatever a response says.
    if (url.origin !== API) throw new GitHubError(0, 'refused to follow a link away from api.github.com');
    let failures = 0;
    let limits = 0;
    for (;;) {
      let response: Response;
      try {
        response = await net.fetch(url.href, {
          method,
          headers: {
            authorization: `Bearer ${token}`,
            accept: 'application/vnd.github+json',
            'user-agent': 'security-dashboard',
            'x-github-api-version': API_VERSION,
            ...(payload !== undefined && { 'content-type': 'application/json' }),
          },
          ...(payload !== undefined && { body: JSON.stringify(payload) }),
        });
      } catch {
        // The underlying message can contain the URL, and with it a repository name.
        if (failures >= RETRIES) throw new GitHubError(0, 'network error');
        await net.sleep(1000 * 2 ** failures++);
        continue;
      }
      const body: unknown = await response.json().catch(() => null);
      const graphqlErrors = (body as { errors?: Array<{ type?: string; message?: string }> } | null)?.errors;
      const isGraphql = url.pathname === '/graphql';
      const failed = !response.ok || (isGraphql && Boolean(graphqlErrors?.length));
      if (!failed) return { body, headers: response.headers };

      const detail = String(
        (isGraphql && graphqlErrors?.[0]?.message) || (body as { message?: unknown } | null)?.message || 'no explanation',
      ).slice(0, 300);
      const rateLimited = isGraphql && Boolean(graphqlErrors?.some((e) => e.type === 'RATE_LIMITED'));
      const wait = rateLimitWait(response, detail, rateLimited, net.now());
      if (wait !== null && wait <= MAX_WAIT_MS && limits < RETRIES) {
        limits += 1;
        await net.sleep(wait);
      } else if (wait === null && response.status >= 500 && failures < RETRIES) {
        await net.sleep(1000 * 2 ** failures++);
      } else {
        throw new GitHubError(response.status, detail);
      }
    }
  }

  return {
    get: async <T>(path: string) => (await request('GET', path)).body as T,
    post: async <T>(path: string, payload?: unknown) => (await request('POST', path, payload)).body as T,
    async paginate<T>(path: string, key?: string) {
      const items: T[] = [];
      let next: string | null = path;
      while (next) {
        const reply: Reply = await request('GET', next);
        const page = key ? (reply.body as Record<string, unknown>)?.[key] : reply.body;
        if (!Array.isArray(page)) throw new GitHubError(200, 'unexpected response shape');
        items.push(...(page as T[]));
        next = nextPage(reply.headers);
      }
      return items;
    },
    graphql: async <T>(query: string, variables: Record<string, unknown>) =>
      ((await request('POST', '/graphql', { query, variables })).body as { data: T }).data,
  };
}

interface Installation {
  id: number;
  account: { id: number } | null;
  suspended_at: string | null;
}

/**
 * A token for the installation on the App's own account, and only that one: should an App ever be made public, other
 * people's installations are ignored.
 */
export async function ownerInstallation(
  appId: number,
  pem: string,
  net: Net,
): Promise<{ installationId: number; account: string; token: string }> {
  const asApp = createClient(appJwt(appId, pem, net.now()), net);
  const { owner } = await asApp.get<{ owner: { id: number; login: string } }>('/app');
  const installations = await asApp.paginate<Installation>('/app/installations?per_page=100');
  const own = installations.find((i) => i.account?.id === owner.id);
  if (!own) throw new GitHubError(404, 'The App is not installed on its owner account');
  if (own.suspended_at) throw new GitHubError(403, 'The installation is suspended');
  const { token } = await asApp.post<{ token: string }>(`/app/installations/${own.id}/access_tokens`);
  return { installationId: own.id, account: owner.login, token };
}
