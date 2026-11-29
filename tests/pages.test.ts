import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { D1Database } from '@cloudflare/workers-types';
import { TABLES } from '../src/shared/columns.ts';
import { publishSnapshot } from '../src/shared/publish.ts';
import { buildSnapshot } from '../src/shared/snapshot.ts';
import { setPublicMode } from '../src/worker/db/settings.ts';
import { formatDate, formatDateTime } from '../src/worker/pages/format.ts';
import { mockupResults } from '../fixtures/mockup.ts';
import { largeResults } from '../fixtures/large.ts';
import { testApp } from './helpers/app.ts';

type App = Awaited<ReturnType<typeof testApp>>;

async function page(app: App, path: string, as: 'admin' | 'member' = 'admin'): Promise<string> {
  const response = await app.get(path, { as });
  assert.equal(response.status, 200, path);
  return response.text();
}
const rowCount = (body: string) => body.split('<tbody>')[1]!.split('</tbody>')[0]!.split('<tr').length - 1;
const PAGES = Object.values(TABLES).map((t) => t.path);

test('dates are shown in UTC', () => {
  assert.equal(formatDate('2026-11-02T23:30:00Z'), '02 Nov 2026');
  assert.equal(formatDateTime('2026-11-28T06:10:00Z'), '28 Nov 2026, 06:10 UTC');
  assert.equal(formatDate('not a date'), 'not a date');
});

test('the side menu ends with the running version, for users and visitors', async () => {
  const manifest = readFileSync(new URL('../package.json', import.meta.url), 'utf8');
  const { version } = JSON.parse(manifest) as { version: string };
  const app = await testApp();
  await setPublicMode(app.env.DB, true);
  for (const as of ['admin', undefined] as const) {
    const body = await (await app.get('/', { as })).text();
    const menu = body.split('</nav>')[0]!;
    assert.ok(menu.trimEnd().endsWith(`<div class="version">v${version}</div>`), as ?? 'visitor');
  }
});

test('overview shows totals and repos', async () => {
  const body = await page(await testApp(), '/');
  for (const text of [
    'Open security issues across 4 repositories in sample-org and sample-user.',
    'Last synced 28 Nov 2026, 06:10 UTC',
    '1 critical · 2 high',
    '4 critical · 9 high',
    '0 critical · 3 high',
    '2 valid secrets',
    'sample-org/payments-api',
    'sample-user/map-tool',
    'Repositories with open alerts',
  ]) {
    assert.ok(body.includes(text), text);
  }
  assert.match(body, /<a [^>]*href="https:\/\/github\.com\/sample-org\/payments-api"/);
  assert.match(body, /<select name="owner"[\s\S]*All owners[\s\S]*sample-org[\s\S]*sample-user/);
});

test('the owner selection is kept', async () => {
  const body = await page(await testApp(), '/?owner=sample-user&sort=repo');
  assert.equal(rowCount(body), 2);
  assert.match(body, /<option value="sample-user" selected>/);
  assert.match(body, /<input type="hidden" name="sort" value="repo">/);
});

test('not enabled renders as a dash, never zero', async () => {
  const results = mockupResults();
  for (const repo of results) repo.alerts.secret_scanning = null;
  const app = await testApp({ results });
  const overview = await page(app, '/');
  assert.ok(overview.includes('Not enabled'));
  assert.doesNotMatch(overview, /valid secrets/);
  const row = overview.split('<tbody>')[1]!.split('</tr>')[0]!;
  assert.match(row, /title="Not enabled">—/);
  assert.ok((await page(app, '/secret-scanning')).includes('Not enabled on any repository.'));
});

/** The count cells of one overview row, after the repository and visibility cells. */
function countCells(overview: string, repo: string): string[] {
  const row = overview.split('<tbody>')[1]!.split('</tr>').find((r) => r.includes(`>${repo}</a>`))!;
  return [...row.matchAll(/<td[\s\S]*?<\/td>/g)].map((m) => m[0]).slice(2);
}

test('overview counts link to the alerts of that repository', async () => {
  const app = await testApp();
  const cells = countCells(await page(app, '/'), 'sample-org/payments-api');
  const expected = [
    ['/advisories', 'Security advisories', 1],
    ['/dependabot', 'Dependabot alerts', 8],
    ['/code-scanning', 'Code scanning alerts', 3],
    ['/secret-scanning', 'Secret scanning alerts', 1],
  ] as const;
  for (const [i, [path, label, count]] of expected.entries()) {
    const href = `${path}?repo=sample-org%2Fpayments-api`;
    assert.equal(
      cells[i],
      `<td class="num"><a href="${href}" aria-label="${label} in sample-org/payments-api: ${count}">${count}</a></td>`,
    );
    const target = await page(app, href);
    assert.equal(rowCount(target), count, path);
    assert.ok(target.includes(`Showing 1–${count} of ${count}`), path);
  }
});

test('a count of zero or a feature that is not enabled is not a link', async () => {
  const results = mockupResults();
  for (const repo of results) repo.alerts.secret_scanning = null;
  const cells = countCells(await page(await testApp({ results }), '/'), 'sample-user/web-frontend');
  assert.equal(cells[0], '<td class="num">0</td>');
  assert.doesNotMatch(cells[3]!, /<a /);
  assert.match(cells[3]!, /title="Not enabled">—/);
});

test('every column has a sort link and a closed filter', async () => {
  const app = await testApp();
  for (const table of Object.values(TABLES)) {
    const body = await page(app, table.path);
    for (const column of table.columns) {
      assert.ok(body.includes(`aria-label="Sort by ${column.label}"`), `${table.id} sort ${column.key}`);
      assert.ok(body.includes(`aria-label="Filter ${column.label}"`), `${table.id} filter ${column.key}`);
    }
    assert.doesNotMatch(body, /<details[^>]*\sopen/);
  }
});

test('the active sort and filter are marked', async () => {
  const body = await page(await testApp(), '/dependabot?severity=critical&severity=high');
  assert.ok(body.includes('aria-label="Filter Severity, 2 selected"'));
  assert.match(body, /<details class="fl on">/);
  assert.match(body, /<span class="badge">2<\/span>/);
  assert.match(body, /<th[^>]*aria-sort="descending"[^>]*>[\s\S]{0,200}Sort by Opened/);
  assert.match(body, /value="critical" checked>/);
  assert.doesNotMatch(body, /value="low" checked/);
});

test('sort links toggle direction, keep filters and return to the first page', async () => {
  const body = await page(await testApp(), '/dependabot?severity=high&page=1');
  const link = (label: string) => new RegExp(`href="([^"]*)" aria-label="Sort by ${label}"`).exec(body)![1]!;
  assert.equal(link('Opened'), '/dependabot?sort=opened&amp;dir=asc&amp;severity=high');
  assert.equal(link('CVSS'), '/dependabot?sort=cvss&amp;dir=desc&amp;severity=high');
  assert.equal(link('Repository'), '/dependabot?sort=repo&amp;dir=asc&amp;severity=high');
});

test('filter popovers offer values, ranges and hints', async () => {
  const body = await page(await testApp(), '/dependabot?cvss.min=5&opened.max=2026-11-20');
  assert.match(body, /name="value" value="sample-org\/payments-api" checked>/);
  assert.match(body, /type="number"[^>]*name="min"[^>]*value="5"/);
  assert.ok(body.includes('Values range from 3.7 to 9.8'));
  assert.match(body, /type="date"[^>]*name="max"[^>]*value="2026-11-20"/);
  assert.match(body, /Dates range from \d\d Oct to 24 Nov 2026/);
  assert.match(body, /method="post" action="\/dependabot\?cvss\.min=5&amp;opened\.max=2026-11-20"/);
});

test('alert title deep-links to GitHub, and only to GitHub', async () => {
  const body = await page(await testApp(), '/dependabot');
  assert.match(
    body,
    /<a href="https:\/\/github\.com\/sample-org\/payments-api\/security\/dependabot\/1">Prototype pollution/,
  );
  const results = mockupResults();
  results[0]!.alerts.dependabot![0]!.url = 'javascript:alert(1)';
  const hostile = await page(await testApp({ results }), '/dependabot');
  assert.ok(!hostile.includes('javascript:'));
  assert.match(hostile, /<a href="#">/);
});

test('hostile text is escaped and filterable', async () => {
  const title = '<script>alert(1)</script> "x" & \'y\' 🎉\nline';
  const results = mockupResults();
  results[0]!.alerts.dependabot![0]!.title = title;
  const app = await testApp({ results });
  const body = await page(app, '/dependabot');
  assert.ok(!body.includes('<script>alert'));
  assert.ok(body.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));

  // A browser submits line breaks in form values as CRLF.
  const response = await app.post(
    '/dependabot',
    [['column', 'title'], ['value', title.replace('\n', '\r\n')]],
    { as: 'admin' },
  );
  assert.equal(response.status, 303);
  const filtered = await page(app, response.headers.get('location')!);
  assert.equal(rowCount(filtered), 1);
  assert.ok(filtered.includes('Showing 1–1 of 1'));
});

test('filter POST redirects to a canonical URL', async () => {
  const app = await testApp();
  const response = await app.post(
    '/dependabot?sort=cvss&dir=asc&page=3&junk=1',
    [['column', 'severity'], ['value', 'critical'], ['value', 'high']],
    { as: 'member' },
  );
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), '/dependabot?sort=cvss&dir=asc&severity=critical&severity=high');
  const cleared = await app.post('/dependabot?severity=high', [['column', 'severity']], { as: 'member' });
  assert.equal(cleared.headers.get('location'), '/dependabot');
  const overview = await app.post('/', [['column', 'dependabot'], ['min', '5'], ['max', '']], { as: 'member' });
  assert.equal(overview.headers.get('location'), '/?dependabot.min=5');
});

test('a selection too large for a URL keeps the old filter', async () => {
  const results = largeResults();
  const app = await testApp({ results });
  const titles = buildSnapshot(results).facets.dependabot.title!.values!.slice(0, 400);
  const response = await app.post(
    '/dependabot?severity=high',
    [['column', 'title'], ...titles.map((t): [string, string] => ['value', t])],
    { as: 'admin' },
  );
  const location = response.headers.get('location')!;
  assert.equal(location, '/dependabot?severity=high&notice=too-large');
  assert.ok((await page(app, location)).includes('Selection too large'));
});

test('no data yet and no app configured are explained', async () => {
  const empty = await testApp({ results: null });
  for (const path of PAGES) assert.ok((await page(empty, path)).includes('No data yet'), path);
  const response = await empty.post('/dependabot', [['column', 'severity']], { as: 'admin' });
  assert.equal(response.status, 303);
  await publishSnapshot(empty.db.sql, buildSnapshot([]), {
    id: 'none',
    syncedAt: '2026-11-28T06:10:00Z',
    notice: 'no-apps',
  });
  assert.ok((await page(empty, '/')).includes('No GitHub App is configured'));
  assert.ok((await page(empty, '/dependabot', 'member')).includes('Ask an admin'));
});

test('an empty result keeps the headers and offers to clear filters', async () => {
  const body = await page(await testApp(), '/dependabot?repo=nope');
  assert.ok(body.includes('No matching alerts'));
  assert.ok(body.includes('aria-label="Filter Repository, 1 selected"'));
  assert.match(body, /<a href="\/dependabot">Clear all filters<\/a>/);
});

test('admin link only for admins', async () => {
  const app = await testApp();
  assert.ok((await page(app, '/', 'admin')).includes('href="/admin"'));
  assert.ok(!(await page(app, '/', 'member')).includes('href="/admin"'));
  const denied = await app.get('/admin', { as: 'member' });
  const body = await denied.text();
  assert.ok(body.includes('Dependabot'), 'the denied page keeps the navigation');
  assert.ok(!body.includes('href="/admin"'));
});

test('navigation shows counts and marks the current page', async () => {
  const body = await page(await testApp(), '/dependabot');
  assert.match(body, /<a href="\/dependabot" aria-current="page"[^>]*><span>Dependabot<\/span><span class="n">27<\/span>/);
});

test('pager', async () => {
  const app = await testApp({ results: largeResults() });
  const first = await page(app, '/dependabot');
  assert.ok(first.includes('Showing 1–100 of 1000'));
  assert.equal(rowCount(first), 100);
  assert.match(first, /<a href="\/dependabot\?page=2" rel="next">Next<\/a>/);
  assert.doesNotMatch(first, /rel="prev"/);
  const filtered = await page(app, '/dependabot?severity=high&page=2');
  assert.ok(filtered.includes('Showing 101–200 of 250'));
  assert.match(filtered, /<a href="\/dependabot\?severity=high" rel="prev">Previous<\/a>/);
  assert.match(filtered, /<a href="\/dependabot\?severity=high&amp;page=3" rel="next">Next<\/a>/);
});

test('no inline styles or scripts', async () => {
  const app = await testApp();
  const bodies = await Promise.all(PAGES.map((path) => page(app, path)));
  bodies.push(await (await app.get('/login')).text());
  bodies.push(await (await app.get('/admin', { as: 'member' })).text());
  for (const body of bodies) {
    assert.doesNotMatch(body, /\sstyle=|<style|<script(?![^>]*\ssrc=)|\son\w+=/);
  }
});

test('a table page needs at most 8 database queries', async () => {
  const app = await testApp();
  const db = app.env.DB;
  let queries = 0;
  app.env.DB = {
    prepare: (sql: string) => {
      queries += 1;
      return db.prepare(sql);
    },
  } as unknown as D1Database;
  for (const path of PAGES) {
    queries = 0;
    await page(app, `${path}?sort=repo`);
    assert.ok(queries <= 8, `${path}: ${queries}`);
  }
});
