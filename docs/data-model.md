# Data model

Read this when: you change the schema, the alert model or what a sync stores.
Covers: `src/shared/model.ts`, `src/shared/columns.ts`, `src/shared/snapshot.ts`, `fixtures`

## Model

- A **sync** collects a `RepoResult` per repository: metadata plus, for each of the four alert kinds
  (`advisory`, `dependabot`, `code_scanning`, `secret_scanning`), a list of `AlertRow`.
- `null` instead of a list means **not enabled**. It is shown as "—", never as `0`. Keep that distinction.
- `buildSnapshot` turns the results into what is stored: repository rows with counts, alert rows, a `Summary`
  (totals for the overview cards and sidebar) and filter **facets** (distinct values or ranges per column).
- Repositories listed twice are merged.

## Column registry

`src/shared/columns.ts` is the only description of the tables. Add or change a column there:

- `sql` and `value` must describe the same thing: the Worker filters with `sql`, the sync builds facets with `value`.
- `sql` is the only source of SQL identifiers. Request input is always bound as a parameter.
- Enum options marked `optional` are offered only when the data contains them.

## Sample data

`fixtures/mockup.ts` reproduces the numbers in the design mockups; `fixtures/large.ts` makes 1,000 alerts. All names
are placeholders.
