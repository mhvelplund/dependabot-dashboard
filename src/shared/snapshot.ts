/** Turns what was collected per repository into what the dashboard stores and shows. */
import { TABLES, type TableSpec } from './columns.ts';
import {
  KINDS,
  type AlertRow,
  type Facet,
  type Kind,
  type KindTotals,
  type RepoResult,
  type RepoRow,
  type Snapshot,
  type Summary,
  type TableId,
} from './model.ts';

const compareText = (a: string, b: string): number => a.localeCompare(b, 'en', { sensitivity: 'base' });

function repoRow(result: RepoResult): RepoRow {
  const counts = Object.fromEntries(KINDS.map((k) => [k, result.alerts[k]?.length ?? null])) as RepoRow['counts'];
  return {
    fullName: result.fullName,
    owner: result.owner,
    visibility: result.visibility,
    url: result.url,
    counts,
    totalOpen: KINDS.reduce((sum, k) => sum + (counts[k] ?? 0), 0),
  };
}

function kindTotals(kind: Kind, results: RepoResult[]): KindTotals {
  const alerts = results.flatMap((r) => r.alerts[kind] ?? []);
  return {
    available: results.some((r) => r.alerts[kind] !== null),
    open: alerts.length,
    critical: alerts.filter((a) => a.severity === 'critical').length,
    high: alerts.filter((a) => a.severity === 'high').length,
    active: alerts.filter((a) => a.validity === 'active').length,
  };
}

function tableFacets(spec: TableSpec, rows: Array<AlertRow | RepoRow>): Record<string, Facet> {
  return Object.fromEntries(
    spec.columns.map((column) => {
      const values = rows.map((row) => column.value(row)).filter((v) => v !== null);
      if (column.type === 'number') {
        const numbers = values.map(Number);
        if (numbers.length === 0) return [column.key, {}];
        const min = numbers.reduce((a, b) => Math.min(a, b));
        const max = numbers.reduce((a, b) => Math.max(a, b));
        return [column.key, { min: String(min), max: String(max) }];
      }
      if (column.type === 'date') {
        const days = values.map((v) => String(v).slice(0, 10)).sort();
        return [column.key, days.length === 0 ? {} : { min: days[0], max: days.at(-1) }];
      }
      return [column.key, { values: [...new Set(values.map(String))].sort(compareText) }];
    }),
  );
}

export function buildSnapshot(results: RepoResult[]): Snapshot {
  // Two Apps on one account would list the same repositories twice.
  const unique = [...new Map(results.map((r) => [r.fullName, r])).values()];
  const repos = unique.map(repoRow);
  const alerts = unique.flatMap((r) => KINDS.flatMap((k) => r.alerts[k] ?? []));
  const summary: Summary = {
    repoCount: repos.length,
    owners: [...new Set(repos.map((r) => r.owner))].sort(compareText),
    totals: Object.fromEntries(KINDS.map((k) => [k, kindTotals(k, unique)])) as Summary['totals'],
  };
  const withOpenAlerts = repos.filter((r) => r.totalOpen > 0);
  const facets = Object.fromEntries(
    Object.values(TABLES).map((spec) => [
      spec.id,
      tableFacets(spec, spec.id === 'repos' ? withOpenAlerts : alerts.filter((a) => a.kind === spec.id)),
    ]),
  ) as Record<TableId, Record<string, Facet>>;
  return { repos, alerts, summary, facets };
}
