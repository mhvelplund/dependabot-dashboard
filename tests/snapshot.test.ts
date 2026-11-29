import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KINDS, severityRank } from '../src/shared/model.ts';
import { TABLES } from '../src/shared/columns.ts';
import { buildSnapshot, publicSnapshot } from '../src/shared/snapshot.ts';
import { mockupResults } from '../fixtures/mockup.ts';
import { largeResults } from '../fixtures/large.ts';

const s = buildSnapshot(mockupResults());

test('mockup totals', () => {
  assert.deepEqual(KINDS.map((k) => s.summary.totals[k].open), [3, 27, 11, 2]);
  assert.equal(s.summary.totals.advisory.critical, 1);
  assert.equal(s.summary.totals.advisory.high, 2);
  assert.equal(s.summary.totals.dependabot.critical, 4);
  assert.equal(s.summary.totals.dependabot.high, 9);
  assert.equal(s.summary.totals.code_scanning.critical, 0);
  assert.equal(s.summary.totals.code_scanning.high, 3);
  assert.equal(s.summary.totals.secret_scanning.active, 2);
  assert.equal(s.summary.repoCount, 4);
  assert.deepEqual(s.summary.owners, ['sample-org', 'sample-user']);
});

test('mockup per-repository counts', () => {
  const counts = Object.fromEntries(s.repos.map((r) => [r.fullName, KINDS.map((k) => r.counts[k])]));
  assert.deepEqual(counts, {
    'sample-org/payments-api': [1, 8, 3, 1],
    'sample-user/web-frontend': [0, 12, 2, 0],
    'sample-org/infra-scripts': [2, 3, 0, 1],
    'sample-user/map-tool': [0, 4, 6, 0],
  });
  assert.equal(s.repos.find((r) => r.fullName === 'sample-org/payments-api')!.totalOpen, 13);
});

test('the five newest Dependabot rows are the mockup rows', () => {
  const newest = s.alerts
    .filter((a) => a.kind === 'dependabot')
    .sort((a, b) => b.openedAt.localeCompare(a.openedAt))
    .slice(0, 5);
  assert.deepEqual(
    newest.map((a) => [a.title, a.severity, a.cvss, a.package, a.fixVersion, a.openedAt.slice(0, 10)]),
    [
      ['Prototype pollution in example-merge allows property injection', 'critical', 9.8, 'example-merge 2.1.0', '2.1.4', '2026-11-24'],
      ['Regular expression denial of service in sample-parser', 'high', 7.5, 'sample-parser 4.0.2', '4.0.7', '2026-11-21'],
      ['Path traversal in demo-archive extraction', 'high', 7.8, 'demo-archive 1.8.0', null, '2026-11-17'],
      ['Information exposure in test-logger debug output', 'medium', 5.3, 'test-logger 0.9.3', '0.9.5', '2026-11-09'],
      ['Insufficient validation in sample-url helper', 'low', 3.7, 'sample-url 3.3.0', '3.3.1', '2026-11-02'],
    ],
  );
});

test('every alert has a unique reference and a GitHub link', () => {
  const keys = s.alerts.map((a) => `${a.kind} ${a.repo} ${a.ref}`);
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(s.alerts.every((a) => a.url.startsWith('https://github.com/')));
});

test('not enabled is null, not zero', () => {
  const copy = mockupResults();
  copy[0]!.alerts.code_scanning = null;
  const row = buildSnapshot(copy).repos.find((r) => r.fullName === copy[0]!.fullName)!;
  assert.equal(row.counts.code_scanning, null);
  assert.equal(row.totalOpen, 1 + 8 + 1);
});

test('a kind enabled nowhere is unavailable', () => {
  const copy = mockupResults();
  for (const repo of copy) repo.alerts.secret_scanning = null;
  const totals = buildSnapshot(copy).summary.totals;
  assert.equal(totals.secret_scanning.available, false);
  assert.equal(totals.dependabot.available, true);
});

test('facets hold sorted distinct values and ranges', () => {
  const dependabot = s.alerts.filter((a) => a.kind === 'dependabot');
  assert.deepEqual(s.facets.dependabot.repo!.values, [...new Set(dependabot.map((a) => a.repo))].sort());
  assert.equal(s.facets.dependabot.cvss!.min, '3.7');
  assert.equal(s.facets.dependabot.cvss!.max, '9.8');
  assert.equal(s.facets.dependabot.opened!.min, dependabot.map((a) => a.openedAt.slice(0, 10)).sort()[0]);
  assert.equal(s.facets.dependabot.opened!.max, '2026-11-24');
  assert.ok(s.facets.dependabot.fix!.values!.includes('No fix yet'));
});

test('every table has a facet for every column', () => {
  for (const spec of Object.values(TABLES)) {
    assert.deepEqual(Object.keys(s.facets[spec.id]).sort(), spec.columns.map((c) => c.key).sort());
  }
});

test('repo facets cover only repos with open alerts', () => {
  const copy = mockupResults();
  copy.push({
    fullName: 'sample-user/quiet',
    owner: 'sample-user',
    visibility: 'public',
    url: 'https://github.com/sample-user/quiet',
    alerts: { advisory: [], dependabot: [], code_scanning: [], secret_scanning: null },
  });
  const snapshot = buildSnapshot(copy);
  assert.equal(snapshot.summary.repoCount, 5);
  assert.ok(!snapshot.facets.repos.repo!.values!.includes('sample-user/quiet'));
});

test('duplicate repos are merged once', () => {
  const doubled = buildSnapshot([...mockupResults(), ...mockupResults()]);
  assert.equal(doubled.repos.length, 4);
  assert.equal(doubled.alerts.length, s.alerts.length);
  assert.equal(doubled.summary.totals.dependabot.open, 27);
});

test('severity ranks order critical first and unknown last', () => {
  const order = ['critical', 'high', 'medium', 'low', 'error', 'warning', 'note', 'unknown'] as const;
  assert.deepEqual(order.map(severityRank), [7, 6, 5, 4, 3, 2, 1, 0]);
});

test('the large fixture has the requested number of Dependabot alerts', () => {
  const large = buildSnapshot(largeResults());
  assert.equal(large.alerts.filter((a) => a.kind === 'dependabot').length, 1000);
  assert.equal(buildSnapshot(largeResults(250)).summary.totals.dependabot.open, 250);
});

test('the public copy holds only public repositories and Dependabot alerts', () => {
  const copy = publicSnapshot(s);
  assert.deepEqual(
    copy.repos.map((r) => [r.fullName, KINDS.map((k) => r.counts[k]), r.totalOpen]),
    [
      ['sample-user/web-frontend', [null, 12, null, null], 12],
      ['sample-user/map-tool', [null, 4, null, null], 4],
    ],
  );
  assert.equal(copy.alerts.length, 16);
  assert.ok(copy.alerts.every((a) => a.kind === 'dependabot'));
  // Nothing about a private repository survives, whether in rows, totals or filter values.
  assert.doesNotMatch(JSON.stringify(copy), /sample-org|payments|infra-scripts|GHSA|code-scanning|service token/i);
});

test('the public totals and filter values are rebuilt from the public rows', () => {
  const copy = publicSnapshot(s);
  assert.equal(copy.summary.repoCount, 2);
  assert.deepEqual(copy.summary.owners, ['sample-user']);
  assert.deepEqual(copy.summary.totals.dependabot, { available: true, open: 16, critical: 0, high: 4, active: 0 });
  for (const kind of ['advisory', 'code_scanning', 'secret_scanning'] as const) {
    assert.deepEqual(copy.summary.totals[kind], { available: false, open: 0, critical: 0, high: 0, active: 0 }, kind);
  }
  assert.deepEqual(copy.facets.dependabot.repo, { values: ['sample-user/map-tool', 'sample-user/web-frontend'] });
  assert.deepEqual(copy.facets.repos.dependabot, { min: '4', max: '12' });
  assert.deepEqual(copy.facets.repos.secrets, {});
});

test('internal repositories are not public, and "not enabled" stays null in the public copy', () => {
  const results = mockupResults();
  results[1]!.visibility = 'internal';
  results[3]!.alerts.dependabot = null;
  const copy = publicSnapshot(buildSnapshot(results));
  assert.deepEqual(
    copy.repos.map((r) => [r.fullName, r.counts.dependabot]),
    [['sample-user/map-tool', null]],
  );
  assert.equal(copy.summary.totals.dependabot.available, false);
  assert.deepEqual(copy.alerts, []);
});

test('building the public copy leaves the full snapshot alone', () => {
  const full = buildSnapshot(mockupResults());
  const before = structuredClone(full);
  publicSnapshot(full);
  assert.deepEqual(full, before);
});
