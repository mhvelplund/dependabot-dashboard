/**
 * The sync job (`.github/workflows/sync.yml`): read every App's alerts and publish one snapshot. If any App fails,
 * nothing is published and the dashboard keeps the last good data. The log holds counts only, because workflow logs of
 * a public repository are public.
 */
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { appAad, decryptSecret } from '../shared/crypto.ts';
import type { RepoMeta, RepoResult } from '../shared/model.ts';
import { publishSnapshot } from '../shared/publish.ts';
import { buildSnapshot } from '../shared/snapshot.ts';
import type { SqlClient } from '../shared/sql.ts';
import { DataError, parseOwn } from '../shared/validation.ts';
import { collectRepo, listRepos } from './collect.ts';
import { loadConfig } from './config.ts';
import { createD1Client } from './d1.ts';
import { SafeError } from './errors.ts';
import { createClient, GitHubError, ownerInstallation, type GitHubClient, type Net } from './github.ts';

export { SafeError };

/** Repositories read in parallel. More risks GitHub's secondary rate limits. */
const CONCURRENCY = 5;

const storedAppSchema = z.object({ app_id: z.int(), key_iv: z.string(), key_ciphertext: z.string() });
type StoredApp = z.infer<typeof storedAppSchema>;

export interface Deps {
  db: SqlClient;
  key: string;
  net: Net;
  log: (line: string) => void;
}

const FAILURE_KINDS = ['repository list', 'Dependabot', 'code scanning', 'secret scanning', 'security advisories'];

/** Text safe for a public log, for errors that escape the whole run. */
export function describeForLog(error: unknown): string {
  if (error instanceof SafeError || error instanceof DataError) return error.message;
  return error instanceof Error ? `unexpected ${error.name}` : 'unexpected error';
}

/** For one App's failure: which step and HTTP status, never GitHub's text, which can name repositories. */
function appFailureForLog(error: unknown): string {
  if (!(error instanceof GitHubError)) return describeForLog(error);
  const kind = FAILURE_KINDS.find((k) => error.detail.startsWith(`${k}:`)) ?? 'GitHub App access';
  return `${kind}, HTTP ${error.status}`;
}

/** The fuller explanation shown to admins on the Admin page. */
function appFailureForAdmin(error: unknown): string {
  return error instanceof GitHubError ? `${error.detail} (HTTP ${error.status})` : describeForLog(error);
}

async function mapLimit<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  let failed = false;
  async function worker(): Promise<void> {
    while (next < items.length && !failed) {
      const index = next++;
      try {
        results[index] = await work(items[index]!);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

async function readPrivateKey(app: StoredApp, key: string): Promise<string> {
  try {
    return await decryptSecret({ iv: app.key_iv, ciphertext: app.key_ciphertext }, key, appAad(app.app_id));
  } catch {
    throw new SafeError(
      'The saved key cannot be decrypted. Check that CREDENTIALS_KEY matches the Worker, then save the key again.',
    );
  }
}

const collectAll = (client: GitHubClient, repos: RepoMeta[]): Promise<RepoResult[]> =>
  mapLimit(repos, CONCURRENCY, (repo) => collectRepo(client, repo));

const countAlerts = (results: RepoResult[]): number =>
  results.reduce((sum, r) => sum + Object.values(r.alerts).reduce((n, list) => n + (list?.length ?? 0), 0), 0);

export async function run({ db, key, net, log }: Deps): Promise<void> {
  const stored = await db.query('SELECT app_id, key_iv, key_ciphertext FROM github_apps ORDER BY app_id');
  const apps = parseOwn(z.array(storedAppSchema), stored, 'The App list');
  const publish = (results: RepoResult[], notice?: 'no-apps') =>
    publishSnapshot(db, buildSnapshot(results), {
      id: crypto.randomUUID(),
      syncedAt: net.now().toISOString(),
      notice,
    });

  if (apps.length === 0) {
    await publish([], 'no-apps');
    log('No GitHub App is configured. The dashboard now shows no data.');
    return;
  }

  const results: RepoResult[] = [];
  let failures = 0;
  for (const [index, app] of apps.entries()) {
    const label = `App ${index + 1} of ${apps.length}`;
    const record = (account: string | null, status: 'ok' | 'error', message: string | null) =>
      db.query(
        'UPDATE github_apps SET account_login = COALESCE(?, account_login), sync_status = ?, sync_message = ?, ' +
          'synced_at = ? WHERE app_id = ?',
        [account, status, message, net.now().toISOString(), app.app_id],
      );
    let account: string | null = null;
    try {
      const installation = await ownerInstallation(app.app_id, await readPrivateKey(app, key), net);
      account = installation.account;
      const client = createClient(installation.token, net);
      const repos = await listRepos(client);
      const collected = await collectAll(client, repos);
      results.push(...collected);
      await record(account, 'ok', null);
      log(`${label}: ${repos.length} repositories, ${countAlerts(collected)} open alerts.`);
    } catch (error) {
      failures += 1;
      await record(account, 'error', appFailureForAdmin(error));
      log(`${label} failed: ${appFailureForLog(error)}`);
    }
  }
  if (failures > 0) {
    throw new SafeError(`${failures} of ${apps.length} Apps failed; the previous data was kept. See the Admin page.`);
  }
  await publish(results);
  log(`Published ${results.length} repositories and ${countAlerts(results)} open alerts.`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const config = loadConfig(process.env);
    await run({
      db: createD1Client(config, fetch),
      key: config.credentialsKey,
      net: { fetch, sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)), now: () => new Date() },
      log: (line) => console.log(line),
    });
  } catch (error) {
    // `::error::` makes the message the annotation that the failure notification quotes.
    const prefix = process.env.GITHUB_ACTIONS ? '::error::' : '';
    console.error(`${prefix}Sync failed: ${describeForLog(error)}`);
    process.exitCode = 1;
  }
}
