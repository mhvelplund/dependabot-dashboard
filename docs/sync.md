# Sync

Read this when: you change alert fetching, snapshot publishing or starting a sync from the dashboard.
Covers: `src/sync/github.ts`

## GitHub access (`src/sync/github.ts`)

- For each App: sign a JWT with its key, find the installation **on the App's own account** (others are ignored), mint
  an installation token.
- REST uses API version `2026-03-10` with `Link` pagination. Tokens are only ever sent to `api.github.com`.
- Rate limits are waited out (at most 15 minutes, three times); server and network errors are retried three times.
- `GitHubError.detail` can name repositories: store it for admins, never log it.
