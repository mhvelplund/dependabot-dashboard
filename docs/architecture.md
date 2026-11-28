# Architecture

Read this when: you are new to the project, or a change crosses the web app and the sync job.
Covers: `src/worker`, `src/shared`, `src/worker/index.ts`

A private dashboard of open GitHub security alerts across several accounts.

```
Browser ──> Worker: pages, sign-in, admin, "Sync now" ──reads──> D1
              │ start workflow, poll its status                   ▲
              ▼                                                   │ writes snapshot
            GitHub Actions sync.yml ──reads alerts──> GitHub API ─┘
```

## Split of work

- **Cloudflare Worker: UI only.** Server-rendered HTML, sign-in, administration, starting and polling the sync.
- **GitHub workflow: all data work.** Reads the encrypted GitHub App keys from D1, fetches alerts, computes counts and
  filter values, and publishes a snapshot to D1.

## Invariants

- No runtime npm dependencies.
- Nothing personal is committed: account names, domain and database ids come from deployment variables.
- Alert data is only served by authenticated routes. Static files hold no data.
- Private keys and secret-scanning values never appear in a response or a log.
- The free Cloudflare tier is the budget: at most 50 D1 queries and 10 ms CPU per request.
