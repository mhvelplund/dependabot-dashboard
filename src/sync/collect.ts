/**
 * Reads a repository's open alerts. A feature that is switched off gives null; anything unexpected, a missing
 * permission included, throws, so a failed read can never look like "no alerts".
 */
import type { AlertRow, RepoMeta, RepoResult } from '../shared/model.ts';
import { GitHubError, type GitHubClient } from './github.ts';
import {
  fromAdvisory,
  fromCodeScanning,
  fromDependabot,
  fromSecretScanning,
  type Advisory,
  type CodeScanningAlert,
  type DependabotNode,
  type SecretScanningAlert,
} from './normalize.ts';

interface ApiRepository {
  full_name: string;
  owner: { login: string };
  visibility?: RepoMeta['visibility'];
  private: boolean;
  html_url: string;
  archived: boolean;
  disabled?: boolean;
}

/** Errors say which part of the sync failed. */
async function during<T>(kind: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof GitHubError) throw new GitHubError(error.status, `${kind}: ${error.detail}`);
    throw error;
  }
}

export async function listRepos(client: GitHubClient): Promise<RepoMeta[]> {
  const repos = await during('repository list', () =>
    client.paginate<ApiRepository>('/installation/repositories?per_page=100', 'repositories'),
  );
  return repos
    .filter((r) => !r.archived && !r.disabled)
    .map((r) => ({
      fullName: r.full_name,
      owner: r.owner.login,
      visibility: r.visibility ?? (r.private ? 'private' : 'public'),
      url: r.html_url,
    }));
}

/** Runs a read, mapping the responses GitHub gives for a switched-off feature to null. */
async function unlessDisabled<T>(
  kind: string,
  disabled: (error: GitHubError) => boolean,
  work: () => Promise<T>,
): Promise<T | null> {
  return during(kind, async () => {
    try {
      return await work();
    } catch (error) {
      if (error instanceof GitHubError && disabled(error)) return null;
      throw error;
    }
  });
}

// The installed version is only available through GraphQL.
const DEPENDABOT_QUERY = `query($owner: String!, $name: String!, $after: String) {
  repository(owner: $owner, name: $name) {
    hasVulnerabilityAlertsEnabled
    vulnerabilityAlerts(states: OPEN, first: 100, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes {
        number
        createdAt
        vulnerableRequirements
        securityVulnerability { severity package { name } firstPatchedVersion { identifier } }
        securityAdvisory { summary severity cvssSeverities { cvssV3 { score } cvssV4 { score } } }
      }
    }
  }
}`;

interface DependabotData {
  repository: {
    hasVulnerabilityAlertsEnabled: boolean;
    vulnerabilityAlerts: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: DependabotNode[] };
  };
}

async function dependabot(client: GitHubClient, repo: RepoMeta): Promise<AlertRow[] | null> {
  return during('Dependabot', async () => {
    const [owner, name] = repo.fullName.split('/');
    const alerts: AlertRow[] = [];
    let after: string | null = null;
    do {
      const data: DependabotData = await client.graphql<DependabotData>(DEPENDABOT_QUERY, { owner, name, after });
      const { hasVulnerabilityAlertsEnabled: enabled, vulnerabilityAlerts: page } = data.repository;
      // The alerts win over the flag, which GitHub may hide from a token that can still read them.
      if (!enabled && alerts.length === 0 && page.nodes.length === 0) return null;
      alerts.push(...page.nodes.map((node) => fromDependabot(repo, node)));
      after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
    } while (after);
    return alerts;
  });
}

async function codeScanning(client: GitHubClient, repo: RepoMeta): Promise<AlertRow[] | null> {
  const alerts = await unlessDisabled(
    'code scanning',
    // Never switched on, never run, or not available for this repository's plan.
    (e) =>
      (e.status === 403 && /not enabled|must be enabled/i.test(e.detail)) ||
      (e.status === 404 && /no analysis found/i.test(e.detail)),
    () => client.paginate<CodeScanningAlert>(`/repos/${repo.fullName}/code-scanning/alerts?state=open&per_page=100`),
  );
  return alerts && alerts.map((a) => fromCodeScanning(repo, a));
}

async function secretScanning(client: GitHubClient, repo: RepoMeta): Promise<AlertRow[] | null> {
  const alerts = await unlessDisabled(
    'secret scanning',
    (e) => e.status === 404 && /disabled|not enabled/i.test(e.detail),
    () =>
      client.paginate<SecretScanningAlert>(
        // hide_secret keeps the values out of the response altogether.
        `/repos/${repo.fullName}/secret-scanning/alerts?state=open&per_page=100&hide_secret=true`,
      ),
  );
  return alerts && alerts.map((a) => fromSecretScanning(repo, a));
}

async function advisories(client: GitHubClient, repo: RepoMeta): Promise<AlertRow[] | null> {
  const found = await unlessDisabled(
    'security advisories',
    // Only public repositories have advisories.
    (e) => e.status === 404 && repo.visibility !== 'public',
    () => client.paginate<Advisory>(`/repos/${repo.fullName}/security-advisories?per_page=100`),
  );
  return found && found.filter((a) => a.state === 'triage' || a.state === 'draft').map((a) => fromAdvisory(repo, a));
}

/** One request at a time per repository, to stay clear of GitHub's secondary rate limits. */
export async function collectRepo(client: GitHubClient, repo: RepoMeta): Promise<RepoResult> {
  return {
    ...repo,
    alerts: {
      advisory: await advisories(client, repo),
      dependabot: await dependabot(client, repo),
      code_scanning: await codeScanning(client, repo),
      secret_scanning: await secretScanning(client, repo),
    },
  };
}
