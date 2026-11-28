# Sync

Read this when: you change alert fetching, snapshot publishing or starting a sync from the dashboard.
Covers: `src/sync/github.ts`, `src/sync/collect.ts`, `src/sync/normalize.ts`

## GitHub access (`src/sync/github.ts`)

- For each App: sign a JWT with its key, find the installation **on the App's own account** (others are ignored), mint
  an installation token.
- REST uses API version `2026-03-10` with `Link` pagination. Tokens are only ever sent to `api.github.com`.
- Rate limits are waited out (at most 15 minutes, three times); server and network errors are retried three times.
- `GitHubError.detail` can name repositories: store it for admins, never log it.

## What is collected (`collect.ts`, `normalize.ts`)

Archived and disabled repositories are skipped. Per repository:

| Kind | Source | "Not enabled" (`null`) when | Notes |
|---|---|---|---|
| Dependabot | GraphQL `vulnerabilityAlerts(states: OPEN)` | `hasVulnerabilityAlertsEnabled` is false | GraphQL because only `vulnerableRequirements` gives the installed version |
| Code scanning | REST, `state=open` | 403 "not enabled" / "must be enabled", 404 "no analysis found" | Security severity, else rule severity |
| Secret scanning | REST, `state=open`, `hide_secret=true` | 404 "disabled" / "not enabled" | GitHub's default patterns only; generic patterns are not requested |
| Advisories | REST, kept if `triage` or `draft` | 404 on a repository that is not public | Only public repositories have them |

**Any other response fails the run**, including "Resource not accessible by integration" (a missing permission).
A failure must never look like "no alerts". If GitHub rewords one of the messages above, the sync fails loudly; add
the new wording in `collect.ts`.

Normalisers copy a fixed set of fields, so a secret's value cannot be stored. CVSS is the v4 score when present,
else v3. Titles are collapsed to one line.
