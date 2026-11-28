import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const docsDir = join(root, 'docs');

/** Markdown files directly in docs/. The gitignored docs/superpowers/ folder is not part of the docs. */
const docFiles = (): string[] => readdirSync(docsDir).filter((f) => f.endsWith('.md')).sort();
const read = (path: string): string => readFileSync(path, 'utf8');

/** Relative link targets of a Markdown file, without anchors. */
function relativeLinks(markdown: string): string[] {
  const text = markdown.replace(/```[\s\S]*?```/g, '');
  return [...text.matchAll(/\]\(([^)\s]+)\)/g)]
    .map((m) => m[1]!)
    .filter((target) => !/^[a-z]+:/i.test(target) && !target.startsWith('#'))
    .map((target) => target.split('#')[0]!);
}

/** A doc's opening paragraph on one line, so that rewrapping the text changes nothing. */
function header(markdown: string): { readWhen?: string; covers?: string } {
  const paragraph = (/^Read this when:[\s\S]*?(?=\n\s*\n|(?![\s\S]))/m.exec(markdown)?.[0] ?? '').replace(/\s+/g, ' ').trim();
  const [, readWhen, covers] = /^Read this when: (.+?)(?: Covers: (.+))?$/.exec(paragraph) ?? [];
  return { readWhen, covers };
}

test('the doc header is read however it is wrapped', () => {
  const expected = { readWhen: 'you change things.', covers: '`a`, `b`' };
  for (const text of [
    '# T\n\nRead this when: you change things.\nCovers: `a`, `b`\n\nBody `c`',
    '# T\n\nRead this when: you change things. Covers: `a`,\n`b`\n\nBody `c`',
    '# T\n\nRead this when: you\nchange things. Covers:\n`a`, `b`\n',
    '# T\n\nRead this when: you change things. Covers: `a`, `b`',
  ]) {
    assert.deepEqual(header(text), expected, JSON.stringify(text));
  }
  assert.equal(header('# T\n\nRead this when: x.\n\nCovers: `a`').covers, undefined, 'a later paragraph is body text');
});

test('every doc is linked from the index', () => {
  const linked = new Set(relativeLinks(read(join(docsDir, 'index.md'))));
  const missing = docFiles().filter((f) => f !== 'index.md' && !linked.has(f));
  assert.deepEqual(missing, []);
});

test('relative links resolve', () => {
  const files = [...docFiles().map((f) => join(docsDir, f)), join(root, 'README.md'), join(root, 'CLAUDE.md')];
  const broken = files.flatMap((file) =>
    relativeLinks(read(file))
      .filter((target) => !existsSync(resolve(dirname(file), target)))
      .map((target) => `${file}: ${target}`),
  );
  assert.deepEqual(broken, []);
});

test('covered paths exist', () => {
  assert.ok(docFiles().length > 1, 'docs/ has topic files');
  const problems: string[] = [];
  for (const name of docFiles().filter((f) => f !== 'index.md')) {
    const { readWhen, covers } = header(read(join(docsDir, name)));
    if (!readWhen) problems.push(`${name}: no "Read this when:" line`);
    if (!covers) {
      problems.push(`${name}: no "Covers:" in the opening paragraph`);
      continue;
    }
    if (covers === '(none yet)') continue;
    const paths = [...covers.matchAll(/`([^`]+)`/g)].map((m) => m[1]!);
    if (paths.length === 0) problems.push(`${name}: "Covers:" names no paths`);
    for (const path of paths) {
      if (!existsSync(join(root, path))) problems.push(`${name}: ${path} does not exist`);
    }
  }
  assert.deepEqual(problems, []);
});
