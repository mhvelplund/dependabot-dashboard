# Development

Read this when: you run, test or debug the project locally. Covers: `mise.toml`, `package.json`, `tsconfig.json`,
`eslint.config.js`, `.pre-commit-config.yaml`, `.cz.toml`, `tests`, `src/dev.ts`, `src/dev-actions.ts`, `scripts/render-config.ts`,
`.dev.vars.example`

## Tools

[mise](https://mise.jdx.dev/) provides the command-line tools (`node`, `gh`, `wrangler`, `pre-commit`, `actionlint`, `commitizen` and the `uv` that installs it).

```bash
mise install         # once per clone
npm ci
pre-commit install   # once per clone: run the checks on every commit and push
```

Run commands in a shell with mise activated, or prefix them with `mise exec --`.

## Run locally

```bash
cp .dev.vars.example .dev.vars   # then fill in the two generated secrets
npm run db:local                 # create or update the local database
npm run dev                      # http://localhost:8787
```

`npm run dev` renders `wrangler.jsonc` and starts `src/dev.ts`, which adds these localhost-only routes:

| URL                                         | Effect                                             |
|---------------------------------------------|----------------------------------------------------|
| `/dev/login?user=<name>&role=admin\|member` | Sign in without GitHub                             |
| `/dev/seed?set=mockup\|large`               | Load sample data (mockup numbers, or 1,000 alerts) |
| `/dev/sync?outcome=success\|failure`        | How the next pretend sync ends                     |

Without a `DISPATCH_TOKEN`, "Sync now" runs against a pretend GitHub Actions API (`src/dev-actions.ts`).

The deployed Worker starts at `src/worker/index.ts` and contains none of this.

## Deployment configuration

`wrangler.jsonc` is generated (and gitignored) by `scripts/render-config.ts` from `DOMAIN`, `D1_DATABASE_ID`,
`BOOTSTRAP_ADMIN` and `SYNC_REPOSITORY` (or `GITHUB_REPOSITORY`). Edit the script, not the file.

## Commit hooks

`.pre-commit-config.yaml` runs these on the files being committed, and again on the files being pushed. It also checks
commit messages:

| Hook                                                                                    | Catches or fixes                            |
|-----------------------------------------------------------------------------------------|---------------------------------------------|
| `trailing-whitespace`, `end-of-file-fixer`, `mixed-line-ending`                         | Fixes whitespace and line endings           |
| `check-yaml`, `check-json`, `check-toml`, `check-merge-conflict`, `check-case-conflict` | Broken or conflicting files                 |
| `check-added-large-files`, `detect-private-key`                                         | Accidental large files and private keys     |
| `eslint` (with `--fix`)                                                                 | Lint errors and warnings                    |
| `type check`                                                                            | TypeScript errors anywhere in the project   |
| `actionlint`                                                                            | Mistakes in `.github/workflows`             |
| `tests` (before a push only)                                                            | Failing tests (`npm test`)                  |
| `commitizen` (on the commit message)                                                    | A message that is not a Conventional Commit |
| `commitizen-range` (before a push only)                                                 | The same, for every commit being pushed     |

A hook that fixes a file stops the commit: stage the change and commit again. Run everything with
`pre-commit run --all-files`. Third-party text in `public/fonts`, the lockfile and the generated `CHANGELOG.md` are
excluded. A clone set up before commitizen was added needs `mise install` and `pre-commit install` again.

## Releases

The version follows from the [Conventional Commits](https://www.conventionalcommits.org) since the last tag:

| Commit                    | While the version is 0.x |
|---------------------------|--------------------------|
| `feat`                    | Next minor version       |
| `fix`, `refactor`, `perf` | Next patch version       |
| Breaking change           | Next minor version       |
| Anything else             | No release               |

`release.yml` runs commitizen (`.cz.toml`), which updates the version in `package.json` and the lockfile, and
`CHANGELOG.md`. Do not edit either by hand. Preview the next release with `cz bump --dry-run`.

## Checks

```bash
npm test          # node:test; no test framework dependency
npm run lint
npm run typecheck
```

Node runs the TypeScript directly, so imports carry `.ts` extensions and only erasable syntax is allowed (no enums or
parameter properties).

Pull requests run lint, type check and tests (`.github/workflows/ci.yml`), and so do pushes to `main`, as the first job
of `release.yml`.

Tests run the real request handler against an in-memory SQLite database with the real migrations (`tests/helpers/db.ts`,
`tests/helpers/app.ts`).
