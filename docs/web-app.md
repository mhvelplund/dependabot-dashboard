# Web app

Read this when: you change pages, tables, filters, styling or browser JavaScript.
Covers: `src/worker/table`, `src/worker/pages`, `src/worker/db/snapshot.ts`, `public`

## Pages

| URL | Page |
|---|---|
| `/` | Overview: totals per alert kind and per-repository counts, with an owner select |
| `/advisories`, `/dependabot`, `/code-scanning`, `/secret-scanning` | One table each |

`pages/dashboard.ts` handles all five: `GET` renders, `POST` applies a filter popover and answers `303` to the
canonical `GET` address (or back with `notice=too-large` past 8,000 characters). Columns come from the registry, so a
new column needs a cell in `pages/alerts.ts` or `pages/overview.ts` only if it needs special formatting.

## Rendering rules

- Build HTML only with the `html` tag (`pages/html.ts`); it escapes every value.
- The content security policy allows only this origin: no inline `style`, `<script>` or `on…=` attributes.
- "Not enabled" is "—", never `0`.
- Link to GitHub only through `safeGitHubUrl`.

## Look

The design mockups live in the local, gitignored `.design/` folder. `public/app.css` carries their palette (CSS
variables at the top), pills and filter popovers. Fonts are self-hosted in `public/fonts` (SIL Open Font License,
copies alongside). Below 720 px the sidebar becomes a top bar and filter popovers become bottom sheets. Wide tables
scroll inside `.table-box`.

Files in `public/` are served without sign-in. Never put data there.

## Table state in the URL

| Parameter | Meaning |
|---|---|
| `sort`, `dir` | Column key and `asc`/`desc`; omitted when default |
| `page` | 1-based; 100 rows per page |
| `owner` | Overview only |
| `<key>=v` (repeated) | Only these values |
| `<key>.not=v` (repeated) | All but these values |
| `<key>.min`, `<key>.max` | Inclusive number or date range |

Unknown or invalid parameters are ignored, so stale bookmarks keep working. A checklist filter is stored as whichever
of selected/excluded is shorter (`applyFilterForm`), which keeps URLs short and lets new values appear under an
exclusion.

Filtering and sorting happen in SQL (`query.ts`) because the Worker has only 10 ms of CPU per request. SQL
identifiers come only from the column registry (`src/shared/columns.ts`).
