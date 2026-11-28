/** The shapes shared by the sync job (which produces them) and the Worker (which displays them). */

export const KINDS = ['advisory', 'dependabot', 'code_scanning', 'secret_scanning'] as const;
export type Kind = (typeof KINDS)[number];
export type TableId = Kind | 'repos';

export const SEVERITIES = ['critical', 'high', 'medium', 'low', 'error', 'warning', 'note', 'unknown'] as const;
export type Severity = (typeof SEVERITIES)[number];

/** Higher is more severe: critical is 7, unknown is 0. */
export function severityRank(severity: Severity): number {
  return SEVERITIES.length - 1 - SEVERITIES.indexOf(severity);
}

export interface AlertRow {
  kind: Kind;
  /** `owner/name` */
  repo: string;
  /** Alert number, or GHSA id for advisories. Unique per kind and repo. */
  ref: string;
  title: string;
  url: string;
  /** ISO 8601 */
  openedAt: string;
  severity: Severity | null;
  cvss: number | null;
  /** Package name and, when known, installed version. */
  package: string | null;
  /** First patched version; null means there is no fix yet. */
  fixVersion: string | null;
  state: 'triage' | 'draft' | null;
  ruleId: string | null;
  tool: string | null;
  location: string | null;
  validity: 'active' | 'inactive' | 'unknown' | null;
  bypassed: 'yes' | 'no' | null;
}

export interface RepoMeta {
  fullName: string;
  owner: string;
  visibility: 'private' | 'public' | 'internal';
  url: string;
}

export interface RepoResult extends RepoMeta {
  /** null means the feature is not enabled for the repository, which is different from zero alerts. */
  alerts: Record<Kind, AlertRow[] | null>;
}

export interface RepoRow extends RepoMeta {
  counts: Record<Kind, number | null>;
  totalOpen: number;
}

/** What a column filter offers: distinct values for text and enum columns, a range for numbers and dates. */
export interface Facet {
  values?: string[];
  min?: string;
  max?: string;
}

export interface KindTotals {
  /** False when the feature is enabled on no repository at all. */
  available: boolean;
  open: number;
  critical: number;
  high: number;
  /** Secrets that GitHub reports as still valid. */
  active: number;
}

export interface Summary {
  repoCount: number;
  owners: string[];
  totals: Record<Kind, KindTotals>;
}

export interface Snapshot {
  repos: RepoRow[];
  alerts: AlertRow[];
  summary: Summary;
  facets: Record<TableId, Record<string, Facet>>;
}
