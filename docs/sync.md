# Sync

Read this when: you change alert fetching, snapshot publishing or starting a sync from the dashboard. Covers:
`src/sync`, `src/worker/sync`, `src/worker/pages/sync.ts`

## Failure alerts

When the sync job fails or times out, whether it was scheduled or started from the dashboard, the `notify-failure` job
in `sync.yml` sends an [ntfy.sh](https://ntfy.sh) push with
[mhvelplund/notify-failure](https://github.com/mhvelplund/notify-failure), titled "Sync failed: <step>". It quotes the
job's first `::error::` line, which holds counts only. Set the `NTFY_TOPIC` secret to receive it.

## Starting a sync from the dashboard (`src/worker/sync`)

Admins only. The Worker holds `DISPATCH_TOKEN`, a fine-grained token that may only run workflows in `SYNC_REPOSITORY`,
and always starts `sync.yml` on `main`.

| Route                       | Does                                                                                                                           |
|-----------------------------|--------------------------------------------------------------------------------------------------------------------------------|
| `POST /sync`                | Starts a run, or returns the queued or running one. JSON `{run}` for `Accept: application/json`, else redirects to `GET /sync` |
| `GET /sync`                 | Status page for use without JavaScript, with Refresh and Back                                                                  |
| `GET /sync/status[?run=id]` | `{run: {id, state, url} \| null}`; `state` is `queued`, `running`, `succeeded` or `failed`                                     |

Errors: 400 bad run id, 409 not configured, 502 GitHub unreachable or refused. Only runs of `sync.yml` are reported.
Rendering a page calls GitHub only through the browser script, which asks for the latest run on load (so scheduled runs
show too), polls every 5 seconds while it is active, reloads the page when a watched run succeeds, and gives up after 20
minutes. The button is disabled when no token or repository is configured, or when there is neither an App nor data to
clear.

## The run (`src/sync/main.ts`, `npm run sync`)

1. Read the Apps from D1. None: publish an empty snapshot with the `no-apps` notice and succeed.
2. For each App, in turn: decrypt its key, read the owner account's repositories (five at a time), and write
   `account_login`, `sync_status` and `sync_message` for the Admin page.
3. If any App failed, publish nothing and exit 1. Otherwise publish one snapshot and its public copy (see
   [data-model.md](data-model.md)).

Environment: `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` (D1 edit), `D1_DATABASE_ID`, `CREDENTIALS_KEY`. It uses
D1's HTTP API (`d1.ts`) and needs only the runtime dependencies (`npm ci --omit=dev`).

**Logging rule:** workflow logs of a public repository are public. Log counts, App positions, step names and HTTP
statuses only. Only a `SafeError` message is printed as is; other errors print their class name. Never log GitHub's
error text, repository or account names, alert text, tokens or keys.

## GitHub access (`src/sync/github.ts`)

- For each App: sign a JWT with its key, find the installation **on the App's own account** (others are ignored), mint
  an installation token.
- REST uses API version `2026-03-10` with `Link` pagination. Tokens are only ever sent to `api.github.com`.
- Rate limits are waited out (at most 15 minutes, three times); server and network errors are retried three times.
- `GitHubError.detail` can name repositories: store it for admins, never log it.

## What is collected (`collect.ts`, `normalize.ts`)

Archived and disabled repositories are skipped. Per repository:

| Kind            | Source                                      | "Not enabled" (`null`) when                                      | Notes                                                                     |
|-----------------|---------------------------------------------|------------------------------------------------------------------|---------------------------------------------------------------------------|
| Dependabot      | GraphQL `vulnerabilityAlerts(states: OPEN)` | `hasVulnerabilityAlertsEnabled` is false and no alerts come back | GraphQL because only `vulnerableRequirements` gives the installed version |
| Code scanning   | REST, `state=open`                          | 403 "not enabled" / "must be enabled", 404 "no analysis found"   | Security severity, else rule severity                                     |
| Secret scanning | REST, `state=open`, `hide_secret=true`      | 404 "disabled" / "not enabled"                                   | GitHub's default patterns only; generic patterns are not requested        |
| Advisories      | REST, kept if `triage` or `draft`           | 404 on a repository that is not public                           | Only public repositories have them                                        |

**Any other response fails the run**, including "Resource not accessible by integration" (a missing permission). A
failure must never look like "no alerts". If GitHub rewords one of the messages above, the sync fails loudly; add the
new wording in `collect.ts`.

Normalisers copy a fixed set of fields, so a secret's value cannot be stored. CVSS is the v4 score when present, else
v3. Titles are collapsed to one line.
