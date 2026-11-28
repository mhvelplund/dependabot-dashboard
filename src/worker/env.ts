import type { D1Database, Fetcher } from '@cloudflare/workers-types';

export interface Env {
  DB: D1Database;
  /** Static files in public/. They hold no data. */
  ASSETS: Fetcher;
  /** OAuth App used for sign-in (secrets). */
  GITHUB_CLIENT_ID: string;
  GITHUB_CLIENT_SECRET: string;
  /** HMAC key for session cookies, at least 32 characters (secret). */
  SESSION_SECRET: string;
  /** 32 random bytes, base64. Encrypts GitHub App keys; the sync workflow holds the same value (secret). */
  CREDENTIALS_KEY: string;
  /** Fine-grained token that may start workflows in SYNC_REPOSITORY (secret). */
  DISPATCH_TOKEN?: string;
  /** GitHub username that becomes admin while there is no admin. */
  BOOTSTRAP_ADMIN: string;
  /** `owner/name` of the repository holding sync.yml. */
  SYNC_REPOSITORY: string;
}

/** Everything the handler needs from the outside world, so tests can replace it. */
export interface Deps {
  fetch: typeof fetch;
  now: () => Date;
}
