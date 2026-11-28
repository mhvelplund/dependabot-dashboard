# Web app

Read this when: you change pages, tables, filters, styling or browser JavaScript.
Covers: `src/worker/table`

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
