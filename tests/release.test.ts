/** Runs the version step of release.yml against a real git repository, with stand-ins for commitizen and `gh`. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';

const workflow = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8');
const script = /id: bump\n[\s\S]*?run: \|\n([\s\S]*?)\n\n {6}- name:/.exec(workflow)![1]!.replace(/^ {10}/gm, '');

/** `cz`: the version is in the file VERSION; a bump to $NEXT commits and tags it, and without $NEXT nothing happens. */
const CZ = `#!/bin/sh
case "$*" in
  "version --project") cat VERSION ;;
  *"bump --yes")
    [ -n "$NEXT" ] || exit 0
    echo "$NEXT" > VERSION
    git commit -qam "bump: version x → $NEXT"
    git tag "v$NEXT" ;;
  "changelog --dry-run "*) printf '## heading\\nnotes for %s\\n' "$3" ;;
  *) exit 99 ;;
esac
`;
/** `gh`: a release exists when there is a file of that name in $RELEASES. */
const GH = `#!/bin/sh
case "$1 $2" in
  "api users/"*) echo 1 ;;
  "release view") test -e "$RELEASES/$3" ;;
  *) exit 99 ;;
esac
`;

function repository(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'release-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const [work, bin, releases] = ['work', 'bin', 'releases'].map((name) => join(dir, name)) as [string, string, string];
  for (const path of [work, bin, releases]) mkdirSync(path);
  for (const [name, text] of [['cz', CZ], ['gh', GH]] as const) {
    writeFileSync(join(bin, name), text);
    chmodSync(join(bin, name), 0o755);
  }
  // Without the GIT_* variables of a surrounding hook, which would point git at this project.
  const env: NodeJS.ProcessEnv = {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_'))),
    PATH: `${bin}:${process.env.PATH}`,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'test',
    GIT_AUTHOR_EMAIL: 'test@example.invalid',
    GIT_COMMITTER_NAME: 'test',
    GIT_COMMITTER_EMAIL: 'test@example.invalid',
    RELEASES: releases,
    RUNNER_TEMP: dir,
    GITHUB_OUTPUT: join(dir, 'output'),
    APP_SLUG: 'release-app',
  };
  const git = (...args: string[]): string => execFileSync('git', args, { cwd: work, env, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  const commit = (message: string, version?: string): string => {
    if (version) writeFileSync(join(work, 'VERSION'), `${version}\n`);
    git('add', '-A');
    git('commit', '-q', '--allow-empty', '-m', message);
    return git('rev-parse', 'HEAD');
  };

  return {
    git,
    commit,
    released: (tag: string) => writeFileSync(join(releases, tag), ''),
    /** One run of the step for the tested commit `sha`; `next` is the version commitizen would bump to. */
    run(sha: string, next = '') {
      rmSync(env.GITHUB_OUTPUT!, { force: true });
      const result = spawnSync('bash', ['-e', '-c', script], {
        cwd: work,
        env: { ...env, GITHUB_SHA: sha, NEXT: next },
        encoding: 'utf8',
      });
      assert.equal(result.status, 0, result.stderr);
      const notes = join(dir, 'notes.md');
      return {
        output: readFileSync(env.GITHUB_OUTPUT!, 'utf8').trim().split('\n'),
        notes: existsSync(notes) ? readFileSync(notes, 'utf8') : null,
      };
    },
  };
}

/** A repository whose first version was tagged and released by hand. */
function released(t: TestContext) {
  const repo = repository(t);
  repo.commit('chore: set version to 0.1.0', '0.1.0');
  repo.git('tag', 'v0.1.0');
  repo.released('v0.1.0');
  return repo;
}

test('a release-worthy commit is released', (t) => {
  const repo = released(t);
  const sha = repo.commit('feat: a');
  const { output, notes } = repo.run(sha, '0.2.0');
  assert.deepEqual(output, ['released=true', 'version=0.2.0']);
  assert.equal(notes, 'notes for v0.2.0\n');
});

test('nothing is released without a release-worthy commit', (t) => {
  const repo = released(t);
  assert.deepEqual(repo.run(repo.commit('docs: a')).output, ['released=false']);
});

test('a version tagged by hand is not released again', (t) => {
  const repo = repository(t);
  repo.commit('chore: set version to 0.1.0', '0.1.0');
  repo.git('tag', 'v0.1.0');
  assert.deepEqual(repo.run(repo.commit('docs: a')).output, ['released=false']);
});

test('only the tested commit is versioned: a newer one is left to its own run', (t) => {
  const repo = released(t);
  const tested = repo.commit('feat: a');
  repo.commit('feat: pushed while the first was tested');
  assert.deepEqual(repo.run(tested, '0.2.0').output, ['released=false']);
  assert.equal(repo.git('tag'), 'v0.1.0');
});

test('a run repeated after the release could not be created finishes it', (t) => {
  const repo = released(t);
  const tested = repo.commit('feat: a');
  repo.run(tested, '0.2.0');
  // The commit and tag were pushed, but there is no release. The repeated run checks out the newer main.
  const { output, notes } = repo.run(tested, '0.3.0');
  assert.deepEqual(output, ['released=true', 'version=0.2.0']);
  assert.equal(notes, 'notes for v0.2.0\n');

  repo.released('v0.2.0');
  assert.deepEqual(repo.run(tested).output, ['released=false']);
});
