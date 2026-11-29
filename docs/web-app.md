# Web app

Read this when: you change pages, tables, filters, styling or browser JavaScript. Covers: `src/worker/table`,
`src/worker/pages`, `src/worker/db/snapshot.ts`, `public`

## Pages

| URL                                                                | Page                                                                            |
|--------------------------------------------------------------------|---------------------------------------------------------------------------------|
| `/`                                                                | Overview: totals per alert kind and per-repository counts, with an owner select |
| `/advisories`, `/dependabot`, `/code-scanning`, `/secret-scanning` | One table each                                                                  |

On the overview, each count above zero links to that kind's table filtered to the repository (`?repo=owner/name`).

With [public access](auth.md#public-access) on, a visitor who is not signed in gets `/` and `/dependabot` only: one
total card, one count column, no Admin or Sync, the note "Showing public repositories only." and a **Sign in** link
(back to the same address) in the sidebar where **Sign out** is for users. Alert descriptions are plain text for
visitors, since GitHub shows alerts only to people with access to the repository; repository names stay linked.

`pages/dashboard.ts` handles all five: `GET` renders, `POST` applies a filter popover and answers `303` to the canonical
`GET` address (or back with `notice=too-large` past 8,000 characters). Columns come from the registry, so a new column
needs a cell in `pages/alerts.ts` or `pages/overview.ts` only if it needs special formatting.

## Rendering rules

- Build HTML only with the `html` tag (`pages/html.ts`); it escapes every value.
- The content security policy allows only this origin: no inline `style`, `<script>` or `on…=` attributes.
- "Not enabled" is "—", never `0`.
- Link to GitHub only through `safeGitHubUrl`.

## Size limit to watch

Every distinct value of a text column is rendered as a checkbox, so a table page grows with the data. A review
measured the rendering in Node (database time excluded): about 2 ms of CPU for 940 alerts, 6 ms for 3,000 and 12.5 ms
for 6,000, against the free plan's 10 ms. Measure on the deployed Worker, and cap the checklists or load them on demand
before alerts reach about 4,000.

## Browser script

`public/app.js` is the only script, with no build step. Everything it does is optional: without it the filters are plain
`<details>` forms and sorting is plain links. It keeps one popover open, closes it on Escape or an outside click, places
it `fixed` so the scrolling table cannot clip it (a bottom sheet on phones), searches checklists, runs Select all /
Clear on the **displayed** items, and, as in a spreadsheet, applies only the displayed checked items when a search is
active. It also submits the owner select.

Elements with `.js-only` are hidden without the script; `.nojs-only` is hidden with it.

There is no automated browser test: check popovers at 1280 px and 390 px, and with JavaScript off, after changing it.

## Look

The design mockups live in the local, gitignored `.design/` folder. `public/app.css` carries their palette (CSS
variables at the top), pills and filter popovers. Fonts are self-hosted in `public/fonts` (SIL Open Font License, copies
alongside). Above 720 px the sidebar stays in view while the page scrolls, keeping Admin and the account at the bottom
of the window, and scrolls on its own when the window is shorter than its contents. Under the account, the sidebar ends
with the running version (from `package.json`), for visitors too. Below 720 px it becomes a top bar that scrolls away
with the page and leaves the version out, and filter popovers become bottom sheets. Wide tables scroll inside `.table-box`, which
is positioned so that hidden labels cannot widen the page. Above 720 px the box keeps a minimum height, leaving room for
popovers; below it, the box fits its rows and the empty-table message is left-aligned, so that it starts on screen.

Files in `public/` are served without sign-in. Never put data there.

## Table state in the URL

| Parameter                | Meaning                                           |
|--------------------------|---------------------------------------------------|
| `sort`, `dir`            | Column key and `asc`/`desc`; omitted when default |
| `page`                   | 1-based; 100 rows per page                        |
| `owner`                  | Overview only                                     |
| `<key>=v` (repeated)     | Only these values                                 |
| `<key>.not=v` (repeated) | All but these values                              |
| `<key>.min`, `<key>.max` | Inclusive number or date range                    |

Unknown or invalid parameters are ignored, so stale bookmarks keep working. A checklist filter is stored as whichever of
selected/excluded is shorter (`applyFilterForm`), which keeps URLs short and lets new values appear under an exclusion.

Filtering and sorting happen in SQL (`query.ts`) because the Worker has only 10 ms of CPU per request. SQL identifiers
come only from the column registry (`src/shared/columns.ts`).
