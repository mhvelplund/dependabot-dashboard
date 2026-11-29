# Architecture

Read this when: you are new to the project, or a change crosses the web app and the sync job. Covers: `src/worker`,
`src/sync`, `src/shared`

A private dashboard of open GitHub security alerts across several accounts. An admin may open part of it, public
repositories' Dependabot alerts, to visitors.

```text
Browser ──> Worker: pages, sign-in, admin, "Sync now" ──reads──> D1
              │ start workflow, poll its status                   ▲
              ▼                                                   │ writes snapshot
            GitHub Actions sync.yml ──reads alerts──> GitHub API ─┘
```

## Split of work

- **Cloudflare Worker: UI only.** Server-rendered HTML, sign-in, administration, starting and polling the sync.
- **GitHub workflow: all data work.** Reads the encrypted GitHub App keys from D1, fetches alerts, computes counts and
  filter values, and publishes a snapshot to D1.

## Request and data paths

1. A request enters `src/worker/router.ts`, which applies the access guard and calls a page handler. Pages read only the
   current snapshot from D1.
2. `.github/workflows/sync.yml` runs `src/sync/main.ts` daily, or when an admin presses "Sync now". It publishes a new
   snapshot; it never talks to the Worker.
3. The two sides share `src/shared`: the alert model, the column registry, snapshot building and publishing, and key
   encryption.

## Repository layout

| Path                               | Contents                                                  |
|------------------------------------|-----------------------------------------------------------|
| `src/worker`                       | The Cloudflare Worker                                     |
| `src/sync`                         | The sync job                                              |
| `src/shared`                       | Code used by both                                         |
| `src/dev.ts`, `src/dev-actions.ts` | Local-only sign-in, sample data and a pretend Actions API |
| `public`                           | Stylesheet, script, fonts (no data)                       |
| `migrations`                       | D1 schema                                                 |
| `fixtures`, `tests`                | Sample data and tests                                     |

## Invariants

- zod is the only runtime npm dependency. It describes the app's own data (see [data-model.md](data-model.md)).
- Nothing personal is committed: account names, domain and database ids come from deployment variables.
- Alert data is only served to signed-in users, except that with [public access](auth.md#public-access) on, visitors
  get the public copy: public repositories' Dependabot alerts. Static files hold no data.
- Private keys and secret-scanning values never appear in a response or a log.
- The free Cloudflare tier is the budget: at most 50 D1 queries and 10 ms CPU per request.
