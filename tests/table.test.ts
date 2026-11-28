import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TABLES } from '../src/shared/columns.ts';
import type { AlertRow, Snapshot } from '../src/shared/model.ts';
import { publishSnapshot } from '../src/shared/publish.ts';
import { buildSnapshot } from '../src/shared/snapshot.ts';
import { applyFilterForm, parseTableQuery, selectedCount, toSearchParams } from '../src/worker/table/params.ts';
import { PAGE_SIZE, queryRows } from '../src/worker/table/query.ts';
import { mockupResults } from '../fixtures/mockup.ts';
import { largeResults } from '../fixtures/large.ts';
import { testDb } from './helpers/db.ts';

const spec = TABLES.dependabot;
const repos = TABLES.repos;
const mockup = buildSnapshot(mockupResults());

async function published(snapshot: Snapshot = mockup) {
  const db = testDb();
  await publishSnapshot(db.sql, snapshot, { id: 's', syncedAt: '2026-11-28T06:10:00Z' });
  return db.d1;
}
const params = (s: string) => new URLSearchParams(s);
const run = async (table: typeof spec, query: string, snapshot?: Snapshot) =>
  queryRows(await published(snapshot), table, 's', parseTableQuery(table, params(query)));
const dependabot = mockup.alerts.filter((a) => a.kind === 'dependabot');
const refs = (rows: Record<string, unknown>[]) => rows.map((r) => `${r.repo}#${r.ref}`).sort();
const expected = (keep: (a: AlertRow) => boolean) =>
  dependabot.filter(keep).map((a) => `${a.repo}#${a.ref}`).sort();

test('default sort is newest first', async () => {
  const result = await run(spec, '');
  assert.equal(result.rows[0]!.title, 'Prototype pollution in example-merge allows property injection');
  assert.equal(result.total, 27);
  assert.equal(result.pages, 1);
});

test('severity sorts by rank, not alphabet', async () => {
  const result = await run(spec, 'sort=severity&dir=desc');
  const order = [...new Set(result.rows.map((r) => r.severity))];
  assert.deepEqual(order, ['critical', 'high', 'medium', 'low']);
});

test('every column of every table can be sorted both ways', async () => {
  const db = await published();
  for (const table of Object.values(TABLES)) {
    for (const column of table.columns) {
      for (const dir of ['asc', 'desc']) {
        const query = parseTableQuery(table, params(`sort=${column.key}&dir=${dir}`));
        assert.equal(query.sort.key, column.key);
        await queryRows(db, table, 's', query);
      }
    }
  }
});

test('include filter', async () => {
  const result = await run(spec, 'repo=sample-user%2Fmap-tool&repo=sample-org%2Finfra-scripts');
  assert.deepEqual(refs(result.rows), expected((a) => /map-tool|infra-scripts/.test(a.repo)));
});

test('exclude filter keeps rows with no value', async () => {
  const result = await run(spec, 'fix.not=4.0.7');
  assert.deepEqual(refs(result.rows), expected((a) => a.fixVersion !== '4.0.7'));
  assert.ok(result.rows.some((r) => r.fix_version === null));
});

test('filtering on "No fix yet"', async () => {
  const result = await run(spec, 'fix=No+fix+yet');
  assert.deepEqual(refs(result.rows), expected((a) => a.fixVersion === null));
});

test('filters on different columns combine', async () => {
  const result = await run(spec, 'severity=critical&severity=high&repo=sample-user%2Fweb-frontend');
  assert.deepEqual(
    refs(result.rows),
    expected((a) => (a.severity === 'critical' || a.severity === 'high') && a.repo === 'sample-user/web-frontend'),
  );
});

test('number and date filters are inclusive', async () => {
  const number = await run(spec, 'cvss.min=7.5&cvss.max=7.8');
  assert.deepEqual(refs(number.rows), expected((a) => a.cvss! >= 7.5 && a.cvss! <= 7.8));
  const date = await run(spec, 'opened.min=2026-11-09&opened.max=2026-11-21');
  assert.deepEqual(
    refs(date.rows),
    expected((a) => a.openedAt.slice(0, 10) >= '2026-11-09' && a.openedAt.slice(0, 10) <= '2026-11-21'),
  );
});

test('null sorts last both ways and a range excludes nulls', async () => {
  const results = mockupResults();
  results[0]!.alerts.code_scanning = null;
  const snapshot = buildSnapshot(results);
  for (const dir of ['asc', 'desc']) {
    const sorted = await run(repos, `sort=code_scanning&dir=${dir}`, snapshot);
    assert.equal(sorted.rows.at(-1)!.code_scanning, null, dir);
  }
  const ranged = await run(repos, 'code_scanning.min=0', snapshot);
  assert.equal(ranged.total, 3);
});

test('repos table sorts by most open alerts and hides repos with nothing open', async () => {
  const results = mockupResults();
  results.push({
    fullName: 'sample-user/quiet',
    owner: 'sample-user',
    visibility: 'public',
    url: 'https://github.com/sample-user/quiet',
    alerts: { advisory: [], dependabot: [], code_scanning: [], secret_scanning: [] },
  });
  const result = await run(repos, '', buildSnapshot(results));
  assert.deepEqual(
    result.rows.map((r) => r.total_open),
    [14, 13, 10, 6],
  );
});

test('owner filters by owner', async () => {
  const result = await run(repos, 'owner=sample-org');
  assert.deepEqual(result.rows.map((r) => r.full_name).sort(), ['sample-org/infra-scripts', 'sample-org/payments-api']);
});

test('only the current snapshot and the table kind are read', async () => {
  const db = testDb();
  await publishSnapshot(db.sql, mockup, { id: 's', syncedAt: '2026-11-28T06:10:00Z' });
  await db.sql.query(
    "INSERT INTO alerts (snapshot_id, kind, repo, ref, title, url, opened_at) VALUES ('old','dependabot','a/b','1','t','u','2026-01-01')",
  );
  const result = await queryRows(db.d1, spec, 's', parseTableQuery(spec, params('')));
  assert.equal(result.total, 27);
});

test('pages', async () => {
  const large = buildSnapshot(largeResults());
  const first = await run(spec, '', large);
  assert.equal(first.rows.length, PAGE_SIZE);
  assert.equal(PAGE_SIZE, 100);
  assert.equal(first.pages, 10);
  assert.equal(first.total, 1000);
  const beyond = await run(spec, 'page=999', large);
  assert.equal(beyond.page, 10);
  assert.equal(beyond.rows.length, 100);
});

test('paging neither repeats nor skips rows', async () => {
  const db = await published(buildSnapshot(largeResults(250)));
  const seen: Record<string, unknown>[] = [];
  for (const page of [1, 2, 3]) {
    seen.push(...(await queryRows(db, spec, 's', parseTableQuery(spec, params(`sort=severity&page=${page}`)))).rows);
  }
  assert.equal(new Set(refs(seen)).size, 250);
});

test('junk is ignored', async () => {
  const query = parseTableQuery(
    spec,
    params("sort=;DROP&dir=x&page=-1&cvss.min=abc&cvss.max=&opened.min=2026-13&opened.max=2026-02-30&nosuch=1&severity=bogus&owner=x&repo=&title.not="),
  );
  assert.deepEqual(query, { sort: { key: 'opened', dir: 'desc' }, page: 1, filters: {} });
  const hostile = await run(spec, "repo=gone'--&title.not=%22%29%3B+DROP+TABLE+alerts%3B");
  assert.equal(hostile.total, 0);
  const stale = await run(spec, 'repo.not=no-longer-here&page=1e9&sort=total');
  assert.equal(stale.total, 27);
});

test('canonical params round-trip', () => {
  const query = parseTableQuery(
    spec,
    params('sort=cvss&dir=asc&page=3&severity=high&repo.not=a%2Fb&cvss.min=7.0&opened.max=2026-11-20'),
  );
  assert.deepEqual(parseTableQuery(spec, toSearchParams(spec, query)), query);
  const overview = parseTableQuery(repos, params('owner=sample-org&sort=repo'));
  assert.deepEqual(parseTableQuery(repos, toSearchParams(repos, overview)), overview);
});

test('default sort and first page are left out of the URL', () => {
  assert.equal(toSearchParams(spec, parseTableQuery(spec, params('sort=opened&dir=desc&page=1'))).toString(), '');
});

test('include wins over exclude on the same column', () => {
  const query = parseTableQuery(spec, params('repo=a&repo.not=b'));
  assert.deepEqual(query.filters.repo, { type: 'include', values: ['a'] });
});

const facet = mockup.facets.dependabot;
const current = parseTableQuery(spec, params('sort=cvss&dir=asc&page=4&severity=high'));
const submit = (column: string, ...values: string[]) =>
  applyFilterForm(spec, current, new URLSearchParams([['column', column], ...values.map((v): [string, string] => ['value', v])]), facet[column]!);
const REPOS = facet.repo!.values!;

test('form selection becomes the shorter encoding', () => {
  assert.equal(REPOS.length, 4);
  assert.deepEqual(submit('repo', ...REPOS.slice(0, 3)).filters.repo, { type: 'exclude', values: [REPOS[3]] });
  assert.deepEqual(submit('repo', REPOS[0]!).filters.repo, { type: 'include', values: [REPOS[0]] });
  assert.equal(submit('repo', ...REPOS).filters.repo, undefined);
  assert.equal(submit('repo').filters.repo, undefined);
  assert.equal(submit('repo', 'unknown/value').filters.repo, undefined);
});

test('applying a filter resets the page and keeps other filters and the sort', () => {
  const next = submit('repo', REPOS[0]!);
  assert.equal(next.page, 1);
  assert.deepEqual(next.sort, { key: 'cvss', dir: 'asc' });
  assert.deepEqual(next.filters.severity, { type: 'include', values: ['high'] });
  assert.equal(current.filters.repo, undefined, 'the current query is not modified');
});

test('the severity universe is the offered options', () => {
  assert.deepEqual(submit('severity', 'critical', 'high', 'medium', 'low').filters.severity, undefined);
  assert.deepEqual(submit('severity', 'critical', 'high', 'medium').filters.severity, {
    type: 'exclude',
    values: ['low'],
  });
});

test('range forms set and clear bounds', () => {
  const form = (entries: string) => applyFilterForm(spec, current, params(entries), facet.cvss!);
  assert.deepEqual(form('column=cvss&min=7&max=').filters.cvss, { type: 'range', min: '7' });
  assert.deepEqual(form('column=cvss&min=&max=').filters.cvss, undefined);
});

test('values submitted with CRLF match values containing newlines', () => {
  const next = applyFilterForm(spec, current, new URLSearchParams([['column', 'title'], ['value', 'a\r\nb']]), {
    values: ['a\nb', 'c', 'd'],
  });
  assert.deepEqual(next.filters.title, { type: 'include', values: ['a\nb'] });
});

test('a form for an unknown column changes nothing', () => {
  assert.deepEqual(applyFilterForm(spec, current, params('column=nope&value=x'), {}), current);
});

test('selected count for the funnel badge', () => {
  const severity = spec.columns.find((c) => c.key === 'severity')!;
  const repo = spec.columns.find((c) => c.key === 'repo')!;
  const cvss = spec.columns.find((c) => c.key === 'cvss')!;
  assert.equal(selectedCount({ type: 'include', values: ['high', 'low'] }, facet.severity!, severity), 2);
  assert.equal(selectedCount({ type: 'exclude', values: [REPOS[0]!, 'gone'] }, facet.repo!, repo), 3);
  assert.equal(selectedCount({ type: 'range', min: '1', max: '2' }, facet.cvss!, cvss), 1);
});
