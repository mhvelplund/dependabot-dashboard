# Data model

Read this when: you change the schema, the alert model or what a sync stores. Covers: `src/shared/model.ts`,
`src/shared/columns.ts`, `src/shared/snapshot.ts`, `src/shared/records.ts`, `src/shared/validation.ts`,
`src/shared/sql.ts`, `src/shared/publish.ts`, `migrations`, `fixtures`

## Model

- A **sync** collects a `RepoResult` per repository: metadata plus, for each of the four alert kinds (`advisory`,
  `dependabot`, `code_scanning`, `secret_scanning`), a list of `AlertRow`.
- `null` instead of a list means **not enabled**. It is shown as "—", never as `0`. Keep that distinction.
- `buildSnapshot` turns the results into what is stored: repository rows with counts, alert rows, a `Summary` (totals
  for the overview cards and sidebar) and filter **facets** (distinct values or ranges per column).
- Repositories listed twice are merged.

## Schemas

The app's own data is described by [zod](https://zod.dev) schemas, and its types are derived from them
(`z.infer`). Change the schema, not a separate interface.

| Data                                  | Schema in                          | Checked                                  |
|---------------------------------------|------------------------------------|------------------------------------------|
| Alerts, repositories, summary, facets | `src/shared/model.ts`              | The whole snapshot, before it is written |
| Snapshot rows as stored               | `src/shared/records.ts`            | Each page of rows that is read           |
| Stored summary and filter values      | `model.ts`, `db/snapshot.ts`       | When read                                |
| Users, GitHub Apps and settings       | `db/{users,apps,settings}.ts`      | When read (the sync checks its App rows) |
| Session and sign-in cookies           | `auth/session.ts`, `auth/oauth.ts` | When read                                |
| Sync job environment                  | `src/sync/config.ts`               | At start                                 |

- **Responses from GitHub and Cloudflare have no schemas**, by decision. `normalize.ts` copies the fields it needs,
  and the result is checked as part of the snapshot.
- Use `parseOwn` (`validation.ts`). Its `DataError` names the failing place and never the value, so it is safe in a
  public log.
- Stored data that no longer matches (after a schema change, say) makes table pages say "The stored data cannot be
  read" and show no table, with "Sync now" still available. A sync replaces it.
- A snapshot that fails the check is not written; the previous data stays.

## Column registry

`src/shared/columns.ts` is the only description of the tables. Add or change a column there:

- `sql` and `value` must describe the same thing: the Worker filters with `sql`, the sync builds facets with `value`.
- `sql` is the only source of SQL identifiers. Request input is always bound as a parameter.
- Enum options marked `optional` are offered only when the data contains them.

## Storage (D1)

| Table                       | Contents                                                                                  |
|-----------------------------|-------------------------------------------------------------------------------------------|
| `users`                     | Sign-in allowlist and roles                                                               |
| `github_apps`               | One row per GitHub App: encrypted key, and the sync's account name and status             |
| `settings`                  | One row: `public_mode`, off by default                                                    |
| `sync_state`                | One row: the current snapshot id, `synced_at`, summary JSON, notice, and the public pair  |
| `repos`, `alerts`, `facets` | Snapshot data, keyed by `snapshot_id`                                                     |

`publishSnapshot` inserts under a new `snapshot_id`, switches `sync_state` with one `UPDATE`, then deletes other
snapshots. Readers always filter on a current id. Rows are sent as JSON and unpacked with `json_each`, in chunks of at
most 500 rows or 500,000 characters.

### The public copy

Every publish also writes what visitors who are not signed in may see, under `<id>:public`
(`sync_state.public_snapshot_id` and `public_summary`). `publicSnapshot` (`snapshot.ts`) keeps repositories with
visibility `public` (not `internal`) and the kinds in `PUBLIC_KINDS` (`model.ts`: Dependabot only), then builds totals
and facets from those rows alone. Other counts are `null`. It is written whether or not public mode is on.

Free-tier budget: 100,000 rows written per day. A sync writes about two rows per alert and repository (insert and
delete), and two more for each one in the public copy.

Schema changes are new files in `migrations/`; never edit one that has been deployed.

## Sample data

`fixtures/mockup.ts` reproduces the numbers in the design mockups; `fixtures/large.ts` makes 1,000 alerts. All names are
placeholders.
