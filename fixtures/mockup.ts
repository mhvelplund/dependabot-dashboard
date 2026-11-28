/** Sample data with the numbers shown in the design mockups. */
import type { AlertRow, RepoResult, Severity } from '../src/shared/model.ts';
import { alert, on, repository } from './build.ts';

const PAYMENTS = 'sample-org/payments-api';
const WEB = 'sample-user/web-frontend';
const INFRA = 'sample-org/infra-scripts';
const MAP = 'sample-user/map-tool';

function dependabot(
  ref: number,
  repo: string,
  title: string,
  severity: Severity,
  cvss: number,
  pkg: string,
  fixVersion: string | null,
  openedAt: string,
): AlertRow {
  return alert({ kind: 'dependabot', repo, ref: String(ref), title, severity, cvss, package: pkg, fixVersion, openedAt });
}

/** The five rows of the Dependabot mockup. They are the newest. */
const SHOWN = [
  dependabot(1, PAYMENTS, 'Prototype pollution in example-merge allows property injection', 'critical', 9.8, 'example-merge 2.1.0', '2.1.4', on(11, 24)),
  dependabot(2, WEB, 'Regular expression denial of service in sample-parser', 'high', 7.5, 'sample-parser 4.0.2', '4.0.7', on(11, 21)),
  dependabot(3, INFRA, 'Path traversal in demo-archive extraction', 'high', 7.8, 'demo-archive 1.8.0', null, on(11, 17)),
  dependabot(4, MAP, 'Information exposure in test-logger debug output', 'medium', 5.3, 'test-logger 0.9.3', '0.9.5', on(11, 9)),
  dependabot(5, WEB, 'Insufficient validation in sample-url helper', 'low', 3.7, 'sample-url 3.3.0', '3.3.1', on(11, 2)),
];

/** The other 22 of the 27 Dependabot alerts, all older than the rows above. */
function older(): AlertRow[] {
  const repos = [...Array(7).fill(PAYMENTS), ...Array(10).fill(WEB), ...Array(2).fill(INFRA), ...Array(3).fill(MAP)];
  const severities: Severity[] = [
    ...Array(3).fill('critical'),
    ...Array(7).fill('high'),
    ...Array(8).fill('medium'),
    ...Array(4).fill('low'),
  ];
  const scores: Record<string, number> = { critical: 9.1, high: 7.2, medium: 5.5, low: 3.9 };
  return repos.map((repo: string, i) =>
    dependabot(
      6 + i,
      repo,
      `Placeholder issue ${i + 1} in sample-parser`,
      severities[i]!,
      scores[severities[i]!]!,
      'sample-parser 4.0.2',
      '4.0.7',
      on(10, 28 - i),
    ),
  );
}

function advisories(): AlertRow[] {
  const rows: Array<[string, Severity, 'triage' | 'draft', number]> = [
    [PAYMENTS, 'critical', 'triage', 9.1],
    [INFRA, 'high', 'draft', 8.1],
    [INFRA, 'high', 'draft', 7.4],
  ];
  return rows.map(([repo, severity, state, cvss], i) =>
    alert({
      kind: 'advisory',
      repo,
      ref: `GHSA-aaaa-bbbb-000${i + 1}`,
      title: `Placeholder advisory ${i + 1}`,
      severity,
      state,
      cvss,
      openedAt: on(11, 20 - i),
    }),
  );
}

function codeScanning(): AlertRow[] {
  const repos = [...Array(3).fill(PAYMENTS), ...Array(2).fill(WEB), ...Array(6).fill(MAP)];
  const severities: Severity[] = [...Array(3).fill('high'), ...Array(5).fill('medium'), 'warning', 'warning', 'note'];
  return repos.map((repo: string, i) =>
    alert({
      kind: 'code_scanning',
      repo,
      ref: String(i + 1),
      title: `Placeholder code finding ${i + 1}`,
      severity: severities[i]!,
      ruleId: `js/sample-rule-${(i % 3) + 1}`,
      tool: 'CodeQL',
      location: `src/sample-${i + 1}.js:${10 + i}`,
      openedAt: on(11, 19 - i),
    }),
  );
}

function secrets(): AlertRow[] {
  return [PAYMENTS, INFRA].map((repo, i) =>
    alert({
      kind: 'secret_scanning',
      repo,
      ref: String(i + 1),
      title: 'Sample service token',
      validity: 'active',
      bypassed: i === 0 ? 'yes' : 'no',
      openedAt: on(11, 15 - i),
    }),
  );
}

export function mockupResults(): RepoResult[] {
  const alerts = [...SHOWN, ...older(), ...advisories(), ...codeScanning(), ...secrets()];
  return [
    repository(PAYMENTS, 'private', alerts),
    repository(WEB, 'public', alerts),
    repository(INFRA, 'private', alerts),
    repository(MAP, 'public', alerts),
  ];
}
