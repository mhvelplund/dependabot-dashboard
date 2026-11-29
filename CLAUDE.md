# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Read [docs/index.md](docs/index.md) first. It routes each kind of task to one short document.

A private dashboard of open GitHub security alerts across several accounts, on Cloudflare Workers and D1.

## Rules

- Update the covering document in the same commit as the behaviour it describes.
- This repository is public: never commit secrets, account names, domains or database ids.
- zod is the only runtime dependency; ask before adding another.
- The app's own data is described by zod schemas (see [docs/data-model.md](docs/data-model.md)).
- Before committing, run `npm test`, `npm run lint` and `npm run typecheck` (tools come from `mise.toml`).
- Keep the commit hooks installed (`pre-commit install`); do not bypass them.
- Conventional Commits.
- A push to `main` with `feat`, `fix`, `refactor`, `perf` or breaking commits releases and deploys. Never edit the
  version or `CHANGELOG.md` by hand.

## Git workflow

Make every change on its own branch and deliver it as a pull request; do not commit to `main`.

1. Pull the latest `main`: `git switch main && git pull --ff-only`.
2. Create a worktree on a new branch: `git worktree add .worktrees/<name> -b <type>/<name> main`, then run `npm ci`
   in it.
3. Commit there, push the branch and open a pull request against `main`.
4. Watch the pull request. When it is merged, pull `main`, then clean up the local worktree and branch:
   `git worktree remove .worktrees/<name>` and `git branch -D <type>/<name>`.

## Commands

Without an activated mise shell, prefix commands with `mise exec --`.

```bash
mise install && npm ci && pre-commit install       # once per clone
npm test                                           # all tests (node:test)
npm run lint
npm run typecheck
pre-commit run --all-files                         # every commit hook, including actionlint

# One test file, or the tests whose name matches
node --disable-warning=ExperimentalWarning --test tests/table.test.ts
node --disable-warning=ExperimentalWarning --test --test-name-pattern='<regex>' tests/table.test.ts

cp .dev.vars.example .dev.vars                     # once; fill in the two generated secrets
npm run db:local && npm run dev                    # http://localhost:8787
```

Locally, `/dev/login?user=<name>&role=admin` signs in without GitHub and `/dev/seed?set=mockup|large` loads sample
data.

There is no build step. Node runs the TypeScript directly: imports carry `.ts` extensions and only erasable syntax is
allowed (no enums or parameter properties).

## Architecture

Two programs that share data only through D1:

- **Worker** (`src/worker`): server-rendered pages, sign-in, admin, and starting and polling the sync. It reads only the
  current snapshot; collecting and aggregating alerts is the sync job's work.
- **Sync job** (`src/sync`, run by `.github/workflows/sync.yml`): reads alerts from GitHub, builds a snapshot and writes
  it through D1's HTTP API. It never calls the Worker.
- **`src/shared`**: the alert model, column registry, snapshot building and publishing, and key encryption.

`src/shared/columns.ts` is the single description of the tables: the sync builds filter facets from each column's
`value`, the Worker filters and sorts with its `sql`.

`src/worker/router.ts` declares each route `public`, `viewer` (open to visitors while public access is on), `user` or
`admin` and applies the guard. Outside calls and the clock are injected as `Deps`, so tests drive the real handler
against in-memory SQLite with the real migrations (`tests/helpers`). The deployed entry is `src/worker/index.ts`;
`src/dev.ts` adds the local-only routes.

## Constraints that span files

- `null` means "not enabled" and is shown as "—", never `0`. A failed fetch fails the sync; it must never look like
  "no alerts".
- Workflow logs are public: the sync logs counts, positions, step names and HTTP statuses only.
- Private keys and secret-scanning values never reach a response or a log.
- A visitor who is not signed in reads only the public copy of a snapshot (public repositories, `PUBLIC_KINDS`), never
  the full one.
- Free-tier budget per request: 50 D1 queries and 10 ms CPU. Filtering and sorting happen in SQL.
- HTML is built only with the `html` tag (`src/worker/pages/html.ts`). The CSP forbids inline styles and scripts.
- The sync job is installed with `npm ci --omit=dev`, so what it imports may depend only on zod.
- Never edit a deployed file in `migrations/`; add a new one.
- `wrangler.jsonc` is generated; edit `scripts/render-config.ts`.
- Some tests check the docs and workflows (links, each doc's "Covers:" paths, pinned actions).
