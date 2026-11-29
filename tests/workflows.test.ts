import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const directory = join(root, '.github', 'workflows');
const workflows = (): Array<[string, string]> =>
  readdirSync(directory).map((name) => [name, readFileSync(join(directory, name), 'utf8')]);
const workflow = (name: string): string => readFileSync(join(directory, name), 'utf8');

test('workflows that read secrets cannot be triggered by pull requests', () => {
  assert.ok(workflows().length >= 4);
  for (const [name, text] of workflows()) {
    if (text.includes('secrets.')) assert.doesNotMatch(text, /pull_request|issue_comment|workflow_run/, name);
  }
});

/** The owner's own action, followed by major version as in their other projects. Its job holds no other secret. */
const FOLLOWED_BY_VERSION = ['mhvelplund/notify-failure@v1'];

test('third-party actions are pinned to a commit', () => {
  for (const [name, text] of workflows()) {
    for (const [, action, ref] of text.matchAll(/uses:\s*([\w.-]+\/[\w./-]+)@(\S+)/g)) {
      if (action!.startsWith('actions/') || FOLLOWED_BY_VERSION.includes(`${action}@${ref}`)) continue;
      assert.match(ref!, /^[0-9a-f]{40}$/, `${name}: ${action}@${ref}`);
    }
  }
});

test('deploy and sync do nothing in a clone that is not configured', () => {
  for (const name of ['deploy.yml', 'sync.yml']) {
    assert.match(workflow(name), /if: vars\.D1_DATABASE_ID != ''/, name);
  }
});

test('the sync runs daily and on demand, one at a time', () => {
  const sync = workflow('sync.yml');
  assert.match(sync, /cron: '17 5 \* \* \*'/);
  assert.match(sync, /workflow_dispatch:/);
  assert.match(sync, /concurrency:\s+group: sync\s+cancel-in-progress: false/);
});

test('zod is the only runtime dependency', () => {
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { dependencies: object };
  assert.deepEqual(Object.keys(manifest.dependencies), ['zod']);
});

test('the sync job needs only the runtime dependencies', () => {
  assert.match(workflow('sync.yml'), /run: npm ci --omit=dev\n/);
  const copy = mkdtempSync(join(tmpdir(), 'sync-'));
  try {
    cpSync(join(root, 'src'), join(copy, 'src'), { recursive: true });
    cpSync(join(root, 'node_modules', 'zod'), join(copy, 'node_modules', 'zod'), { recursive: true });
    writeFileSync(join(copy, 'package.json'), '{"type":"module"}');
    const run = spawnSync(process.execPath, ['src/sync/main.ts'], { cwd: copy, env: {}, encoding: 'utf8' });
    assert.match(run.stderr, /Sync failed: Missing environment variable CLOUDFLARE_ACCOUNT_ID/);
    assert.equal(run.status, 1);
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
});

test('the first admin\'s username is masked in the public deploy log', () => {
  // GitHub masks secrets, but prints variables in every step's environment.
  assert.match(workflow('deploy.yml'), /BOOTSTRAP_ADMIN: \$\{\{ secrets\.BOOTSTRAP_ADMIN \}\}/);
  for (const [name, text] of workflows()) assert.doesNotMatch(text, /vars\.BOOTSTRAP_ADMIN/, name);
});

test('a failed or timed-out sync sends an alert', () => {
  const job = workflow('sync.yml').split(/^ {2}notify-failure:$/m)[1]!;
  assert.match(job, /needs: sync\s+if: failure\(\)/);
  assert.match(job, /uses: mhvelplund\/notify-failure@v1\n/);
  assert.match(job, /ntfy-topic: \$\{\{ secrets\.NTFY_TOPIC \}\}/);
  assert.deepEqual(job.match(/secrets\.\w+/g), ['secrets.NTFY_TOPIC']);
});

test('releases follow the package version, and breaking changes start a new major version', () => {
  const config = readFileSync(join(root, '.cz.toml'), 'utf8');
  for (const line of [
    'name = "cz_conventional_commits"',
    'version_provider = "npm"',
    'tag_format = "v$version"',
    'major_version_zero = false',
    'update_changelog_on_bump = true',
    'bump_message = "bump: version $current_version → $new_version"',
  ]) {
    assert.ok(config.split('\n').includes(line), line);
  }
});

/** The lines of one job, up to the next job. */
const job = (name: string, id: string): string =>
  workflow(name).split(new RegExp(`^ {2}${id}:$`, 'm'))[1]!.split(/^ {2}[\w-]+:$/m)[0]!;

test('only a release or a manual start deploys', () => {
  const triggers = workflow('deploy.yml').split(/^permissions:/m)[0]!;
  assert.doesNotMatch(triggers, /^ {2}push:/m);
  assert.match(triggers, /^ {2}workflow_call:/m);
  assert.match(triggers, /^ {2}workflow_dispatch:/m);
  assert.match(workflow('deploy.yml'), /ref: \$\{\{ inputs\.ref \}\}/);
});

test('a release is tested first and skips its own bump commit', () => {
  assert.match(workflow('ci.yml'), /^ {2}workflow_call:/m);
  assert.match(job('release.yml', 'test'), /!startsWith\(github\.event\.head_commit\.message, 'bump:'\)/);
  assert.match(job('release.yml', 'test'), /uses: \.\/\.github\/workflows\/ci\.yml\n/);
  assert.match(job('release.yml', 'release'), /needs: test\n/);
});

test('only main is released, and only where a release app is configured', () => {
  assert.match(
    job('release.yml', 'release'),
    /if: vars\.COMMITIZEN_CI_CLIENT_ID != '' && github\.ref == 'refs\/heads\/main'\n/,
  );
});

test('the job with the app token runs no project code', () => {
  const release = job('release.yml', 'release');
  assert.match(release, /install_args: uv pipx:commitizen\n/);
  assert.doesNotMatch(release, /\b(npm|npx|node|mise run)\b/);
  assert.deepEqual([...new Set(release.match(/secrets\.\w+/g))], ['secrets.COMMITIZEN_CI_PRIVATE_KEY']);
});

test('commit and tag are pushed together, and 0.x is a pre-release', () => {
  const release = job('release.yml', 'release');
  assert.match(release, /git push --atomic origin main "v\$VERSION"/);
  assert.match(release, /== 0\.\* \]\]; then prerelease=\(--prerelease\)/);
});

test('the released tag is deployed with the deployment secrets only', () => {
  const deploy = job('release.yml', 'deploy');
  assert.match(deploy, /needs: release\n/);
  assert.match(deploy, /if: needs\.release\.outputs\.released == 'true'\n/);
  assert.match(deploy, /ref: v\$\{\{ needs\.release\.outputs\.version \}\}\n/);
  assert.doesNotMatch(deploy, /inherit/);
  assert.deepEqual(deploy.match(/secrets\.\w+/g), [
    'secrets.CLOUDFLARE_API_TOKEN',
    'secrets.CLOUDFLARE_ACCOUNT_ID',
    'secrets.BOOTSTRAP_ADMIN',
  ]);
});

test('the job with the app token restores no cache', () => {
  // Any job on main, including those that run dependency code, can write to the cache.
  assert.match(job('release.yml', 'release'), /install_args: uv pipx:commitizen\n {10}cache: false\n/);
});
