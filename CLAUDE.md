# CLAUDE.md

Read [docs/index.md](docs/index.md) first. It routes each kind of task to one short document.

## Rules

- Update the covering document in the same commit as the behaviour it describes.
- This repository is public: never commit secrets, account names, domains or database ids.
- zod is the only runtime dependency; ask before adding another.
- The app's own data is described by zod schemas (see [docs/data-model.md](docs/data-model.md)).
- Before committing, run `npm test`, `npm run lint` and `npm run typecheck` (tools come from `mise.toml`).
- Keep the commit hooks installed (`pre-commit install`); do not bypass them.
- Conventional Commits.
