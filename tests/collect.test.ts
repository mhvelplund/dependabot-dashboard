import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { RepoMeta } from '../src/shared/model.ts';
import { collectRepo, listRepos } from '../src/sync/collect.ts';
import { createClient, GitHubError } from '../src/sync/github.ts';
import { failure, fakeNet, withNext, type Call } from './helpers/github.ts';

const repo: RepoMeta = {
  fullName: 'sample-org/payments-api',
  owner: 'sample-org',
  visibility: 'private',
  url: 'https://github.com/sample-org/payments-api',
};

const dependabotNode = (number: number, over: Record<string, unknown> = {}) => ({
  number,
  createdAt: '2026-11-24T10:00:00Z',
  vulnerableRequirements: '= 2.1.0',
  securityVulnerability: {
    severity: 'MODERATE',
    package: { name: 'example-merge' },
    firstPatchedVersion: { identifier: '2.1.4' },
  },
  securityAdvisory: {
    summary: 'Prototype pollution\n in  example-merge',
    severity: 'CRITICAL',
    cvssSeverities: { cvssV3: { score: 5.1 }, cvssV4: { score: 6.9 } },
  },
  ...over,
});

const dependabotPage = (nodes: unknown[], endCursor: string | null = null, enabled = true) =>
  Response.json({
    data: {
      repository: {
        hasVulnerabilityAlertsEnabled: enabled,
        vulnerabilityAlerts: { pageInfo: { hasNextPage: endCursor !== null, endCursor }, nodes },
      },
    },
  });

const codeAlert = (number: number, rule: Record<string, unknown>) => ({
  number,
  created_at: '2026-11-10T10:00:00Z',
  html_url: `https://github.com/sample-org/payments-api/security/code-scanning/${number}`,
  rule: { id: 'js/sql-injection', name: 'js/sql-injection', description: 'Database query built from user input', ...rule },
  tool: { name: 'CodeQL' },
  most_recent_instance: { location: { path: 'src/db.js', start_line: 42 } },
});

const secretAlert = {
  number: 4,
  created_at: '2026-11-11T10:00:00Z',
  html_url: 'https://github.com/sample-org/payments-api/security/secret-scanning/4',
  secret_type: 'github_personal_access_token',
  secret_type_display_name: 'GitHub Personal Access Token',
  secret: 'ghp_SENTINEL',
  validity: 'active',
  push_protection_bypassed: true,
};

const advisory = (state: string, over: Record<string, unknown> = {}) => ({
  ghsa_id: `GHSA-${state}`,
  state,
  summary: `Advisory in ${state}`,
  severity: 'high',
  html_url: `https://github.com/sample-org/payments-api/security/advisories/GHSA-${state}`,
  created_at: '2026-11-12T10:00:00Z',
  cvss_severities: { cvss_v3: { score: 8.1 }, cvss_v4: { score: 0 } },
  ...over,
});

type Overrides = Partial<Record<'dependabot' | 'code' | 'secret' | 'advisories', (call: Call) => Response>>;

function github(overrides: Overrides = {}) {
  const fake = fakeNet((call) => {
    const { pathname } = call.url;
    if (pathname === '/graphql') return (overrides.dependabot ?? (() => dependabotPage([dependabotNode(1)])))(call);
    if (pathname.endsWith('/code-scanning/alerts')) {
      return (overrides.code ?? (() => Response.json([codeAlert(2, { severity: 'error', security_severity_level: 'high' })])))(call);
    }
    if (pathname.endsWith('/secret-scanning/alerts')) {
      return (overrides.secret ?? (() => Response.json([secretAlert])))(call);
    }
    if (pathname.endsWith('/security-advisories')) {
      return (overrides.advisories ?? (() => Response.json([advisory('triage')])))(call);
    }
    throw new Error(pathname);
  });
  return { ...fake, client: createClient('t', fake.net) };
}

test('Dependabot alerts carry the installed version and severity', async () => {
  const result = await collectRepo(github().client, repo);
  assert.deepEqual(result.alerts.dependabot, [
    {
      kind: 'dependabot',
      repo: repo.fullName,
      ref: '1',
      title: 'Prototype pollution in example-merge',
      url: `${repo.url}/security/dependabot/1`,
      openedAt: '2026-11-24T10:00:00Z',
      severity: 'medium',
      cvss: 6.9,
      package: 'example-merge 2.1.0',
      fixVersion: '2.1.4',
      state: null,
      ruleId: null,
      tool: null,
      location: null,
      validity: null,
      bypassed: null,
    },
  ]);
  assert.equal(result.fullName, repo.fullName);
});

test('Dependabot handles missing fixes, scores and versions', async () => {
  const node = dependabotNode(2, {
    vulnerableRequirements: null,
    securityVulnerability: { severity: 'LOW', package: { name: 'thing' }, firstPatchedVersion: null },
    securityAdvisory: { summary: 's', severity: 'LOW', cvssSeverities: { cvssV3: { score: 0 }, cvssV4: { score: 0 } } },
  });
  const range = dependabotNode(3, { vulnerableRequirements: '>= 1.0, < 2.0' });
  const v3 = dependabotNode(4, {
    securityAdvisory: { summary: 's', severity: 'LOW', cvssSeverities: { cvssV3: { score: 7.5 }, cvssV4: null } },
  });
  const [first, second, third] = (
    await collectRepo(github({ dependabot: () => dependabotPage([node, range, v3]) }).client, repo)
  ).alerts.dependabot!;
  assert.deepEqual([first!.package, first!.fixVersion, first!.cvss, first!.severity], ['thing', null, null, 'low']);
  assert.equal(second!.package, 'example-merge >= 1.0, < 2.0');
  assert.equal(third!.cvss, 7.5);
});

test('every Dependabot page is fetched', async () => {
  const { client, calls } = github({
    dependabot: (call) => {
      const { variables } = JSON.parse(call.body) as { variables: { after: string | null } };
      return variables.after === null
        ? dependabotPage(Array.from({ length: 100 }, (_, i) => dependabotNode(i + 1)), 'next')
        : dependabotPage([dependabotNode(101)]);
    },
  });
  assert.equal((await collectRepo(client, repo)).alerts.dependabot!.length, 101);
  const variables = calls.filter((c) => c.url.pathname === '/graphql').map((c) => JSON.parse(c.body).variables);
  assert.deepEqual(variables, [
    { owner: 'sample-org', name: 'payments-api', after: null },
    { owner: 'sample-org', name: 'payments-api', after: 'next' },
  ]);
});

test('code scanning prefers the security severity and records the location', async () => {
  const { client, calls } = github({
    code: () =>
      Response.json([
        codeAlert(2, { severity: 'error', security_severity_level: 'high' }),
        codeAlert(3, { severity: 'warning', security_severity_level: null }),
        codeAlert(4, { severity: 'none', description: '' }),
      ]),
  });
  const alerts = (await collectRepo(client, repo)).alerts.code_scanning!;
  assert.deepEqual(alerts.map((a) => a.severity), ['high', 'warning', 'unknown']);
  assert.equal(alerts[0]!.title, 'Database query built from user input');
  assert.equal(alerts[2]!.title, 'js/sql-injection');
  assert.equal(alerts[0]!.location, 'src/db.js:42');
  assert.equal(alerts[0]!.ruleId, 'js/sql-injection');
  assert.equal(alerts[0]!.tool, 'CodeQL');
  const url = calls.find((c) => c.url.pathname.endsWith('/code-scanning/alerts'))!.url;
  assert.equal(url.search, '?state=open&per_page=100');
});

test('secret values are never kept, and GitHub is asked to hide them', async () => {
  const { client, calls } = github();
  const result = await collectRepo(client, repo);
  assert.ok(!JSON.stringify(result).includes('SENTINEL'));
  const [alert] = result.alerts.secret_scanning!;
  assert.deepEqual(
    [alert!.title, alert!.validity, alert!.bypassed, alert!.ref, alert!.severity],
    ['GitHub Personal Access Token', 'active', 'yes', '4', null],
  );
  const url = calls.find((c) => c.url.pathname.endsWith('/secret-scanning/alerts'))!.url;
  assert.equal(url.searchParams.get('hide_secret'), 'true');
  assert.equal(url.searchParams.get('state'), 'open');
});

test('only triage and draft advisories count', async () => {
  const states = ['triage', 'draft', 'published', 'closed', 'withdrawn'];
  const alerts = (
    await collectRepo(github({ advisories: () => Response.json(states.map((s) => advisory(s))) }).client, repo)
  ).alerts.advisory!;
  assert.deepEqual(alerts.map((a) => a.state), ['triage', 'draft']);
  assert.deepEqual([alerts[0]!.ref, alerts[0]!.cvss, alerts[0]!.severity], ['GHSA-triage', 8.1, 'high']);
});

test('lists longer than a page are followed', async () => {
  const { client } = github({
    secret: ({ url }) =>
      url.searchParams.has('after')
        ? Response.json([{ ...secretAlert, number: 101 }])
        : withNext(
            Array.from({ length: 100 }, (_, i) => ({ ...secretAlert, number: i + 1 })),
            `https://api.github.com/repos/${repo.fullName}/secret-scanning/alerts?after=x`,
          ),
  });
  assert.equal((await collectRepo(client, repo)).alerts.secret_scanning!.length, 101);
});

test('features that are not enabled are null, not empty', async () => {
  for (const code of [
    failure(403, 'Code scanning is not enabled for this repository. Please enable code scanning in the repository settings.'),
    failure(403, 'Advanced Security must be enabled for this repository to use code scanning.'),
    failure(404, 'no analysis found'),
  ]) {
    const result = await collectRepo(github({ code: () => code }).client, repo);
    assert.equal(result.alerts.code_scanning, null);
  }
  const result = await collectRepo(
    github({
      dependabot: () => dependabotPage([], null, false),
      secret: () => failure(404, 'Secret scanning is disabled on this repository.'),
      advisories: () => failure(404, 'Not Found'),
    }).client,
    repo,
  );
  assert.equal(result.alerts.dependabot, null);
  assert.equal(result.alerts.secret_scanning, null);
  assert.equal(result.alerts.advisory, null);
});

test('missing permissions and other failures stop the run, naming the kind', async () => {
  const denied = () => failure(403, 'Resource not accessible by integration', { 'x-ratelimit-remaining': '10' });
  const cases: Array<[keyof Overrides, RegExp, () => Response]> = [
    ['dependabot', /^Dependabot: /, () => Response.json({ errors: [{ type: 'FORBIDDEN', message: 'Resource not accessible by integration' }] })],
    ['code', /^code scanning: /, denied],
    ['secret', /^secret scanning: /, denied],
    ['advisories', /^security advisories: /, denied],
    ['code', /^code scanning: /, () => failure(404, 'Not Found')],
    ['secret', /^secret scanning: /, () => failure(404, 'Not Found')],
    ['code', /^code scanning: /, () => failure(500, 'oops')],
  ];
  for (const [kind, prefix, respond] of cases) {
    await assert.rejects(collectRepo(github({ [kind]: respond }).client, repo), (error: GitHubError) => {
      assert.ok(error instanceof GitHubError);
      assert.match(error.detail, prefix);
      return true;
    });
  }
});

test('a public repository must answer for advisories', async () => {
  const client = github({ advisories: () => failure(404, 'Not Found') }).client;
  await assert.rejects(collectRepo(client, { ...repo, visibility: 'public' }), GitHubError);
});

test('listRepos follows pages and skips archived and disabled repositories', async () => {
  const api = (name: string, over: Record<string, unknown> = {}) => ({
    full_name: `sample-org/${name}`,
    owner: { login: 'sample-org' },
    visibility: 'public',
    private: false,
    html_url: `https://github.com/sample-org/${name}`,
    archived: false,
    disabled: false,
    ...over,
  });
  const { net, calls } = fakeNet(({ url }) =>
    url.searchParams.get('page') === '2'
      ? Response.json({ repositories: [api('last', { visibility: undefined, private: true })] })
      : withNext(
          {
            repositories: [
              ...Array.from({ length: 98 }, (_, i) => api(`r${i}`)),
              api('old', { archived: true }),
              api('blocked', { disabled: true }),
            ],
          },
          'https://api.github.com/installation/repositories?per_page=100&page=2',
        ),
  );
  const repos = await listRepos(createClient('t', net));
  assert.equal(calls[0]!.url.search, '?per_page=100');
  assert.equal(repos.length, 99);
  assert.deepEqual(repos.at(-1), {
    fullName: 'sample-org/last',
    owner: 'sample-org',
    visibility: 'private',
    url: 'https://github.com/sample-org/last',
  });
});

test('Dependabot alerts are kept even if GitHub reports the feature as off', async () => {
  // The flag may be hidden from a token that can still read the alerts; showing "not enabled" would hide them.
  const client = github({ dependabot: () => dependabotPage([dependabotNode(1)], null, false) }).client;
  assert.equal((await collectRepo(client, repo)).alerts.dependabot?.length, 1);
});

test('an alert without its advisory or vulnerability is listed instead of stopping the sync', async () => {
  const nodes = [
    dependabotNode(1, { securityVulnerability: null }),
    dependabotNode(2, { securityAdvisory: null }),
    dependabotNode(3, { securityVulnerability: null, securityAdvisory: null, vulnerableRequirements: null }),
  ];
  const result = await collectRepo(github({ dependabot: () => dependabotPage(nodes) }).client, repo);
  assert.deepEqual(
    result.alerts.dependabot!.map((a) => [a.title, a.severity, a.cvss, a.package, a.fixVersion]),
    [
      ['Prototype pollution in example-merge', 'critical', 6.9, null, null],
      ['Dependabot alert 2', 'medium', null, 'example-merge 2.1.0', '2.1.4'],
      ['Dependabot alert 3', 'unknown', null, null, null],
    ],
  );
});
