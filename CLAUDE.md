# CLAUDE.md

Read [docs/index.md](docs/index.md) first. It routes each kind of task to one short document.

## Rules

- Update the covering document in the same commit as the behaviour it describes.
- This repository is public: never commit secrets, account names, domains or database ids.
- No runtime npm dependencies.
- Before committing, run `npm test`, `npm run lint` and `npm run typecheck` (tools come from `mise.toml`).
- Keep the commit hooks installed (`pre-commit install`); do not bypass them.
- Conventional Commits.
