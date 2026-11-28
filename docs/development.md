# Development

Read this when: you run, test or debug the project locally.
Covers: `mise.toml`, `package.json`, `tsconfig.json`, `eslint.config.js`, `tests`

## Tools

[mise](https://mise.jdx.dev/) provides the command-line tools (`node`, `gh`, `wrangler`).

```bash
mise install      # once per clone
npm ci
```

Run commands in a shell with mise activated, or prefix them with `mise exec --`.

## Checks

```bash
npm test          # node:test; no test framework dependency
npm run lint
npm run typecheck
```

Node runs the TypeScript directly, so imports carry `.ts` extensions and only erasable syntax is allowed (no enums or
parameter properties).
