/**
 * The shapes shared by the sync job (which produces them) and the Worker (which displays them). Each is a zod schema,
 * and its type is derived from it.
 */
import { z } from 'zod';

export const KINDS = ['advisory', 'dependabot', 'code_scanning', 'secret_scanning'] as const;
export const kindSchema = z.enum(KINDS);
export type Kind = z.infer<typeof kindSchema>;

/** The only alert kinds that visitors who are not signed in may ever see, for public repositories. */
export const PUBLIC_KINDS: readonly Kind[] = ['dependabot'];

/** Appended to a snapshot id to name its public copy. */
export const PUBLIC_ID_SUFFIX = ':public';

export const tableIdSchema = z.enum([...KINDS, 'repos']);
export type TableId = z.infer<typeof tableIdSchema>;

export const SEVERITIES = ['critical', 'high', 'medium', 'low', 'error', 'warning', 'note', 'unknown'] as const;
export const severitySchema = z.enum(SEVERITIES);
export type Severity = z.infer<typeof severitySchema>;

/** Higher is more severe: critical is 7, unknown is 0. */
export function severityRank(severity: Severity): number {
  return SEVERITIES.length - 1 - SEVERITIES.indexOf(severity);
}

export const advisoryStateSchema = z.enum(['triage', 'draft']);
export const validitySchema = z.enum(['active', 'inactive', 'unknown']);
export const yesNoSchema = z.enum(['yes', 'no']);
export const visibilitySchema = z.enum(['private', 'public', 'internal']);

const count = z.int().nonnegative();

export const alertRowSchema = z.object({
  kind: kindSchema,
  /** `owner/name` */
  repo: z.string().min(1),
  /** Alert number, or GHSA id for advisories. Unique per kind and repo. */
  ref: z.string().min(1),
  title: z.string(),
  url: z.string(),
  /** ISO 8601 */
  openedAt: z.string(),
  severity: severitySchema.nullable(),
  cvss: z.number().nullable(),
  /** Package name and, when known, installed version. */
  package: z.string().nullable(),
  /** First patched version; null means there is no fix yet. */
  fixVersion: z.string().nullable(),
  state: advisoryStateSchema.nullable(),
  ruleId: z.string().nullable(),
  tool: z.string().nullable(),
  location: z.string().nullable(),
  validity: validitySchema.nullable(),
  bypassed: yesNoSchema.nullable(),
});
export type AlertRow = z.infer<typeof alertRowSchema>;

export const repoMetaSchema = z.object({
  fullName: z.string().min(1),
  owner: z.string().min(1),
  visibility: visibilitySchema,
  url: z.string(),
});
export type RepoMeta = z.infer<typeof repoMetaSchema>;

export const repoResultSchema = repoMetaSchema.extend({
  /** null means the feature is not enabled for the repository, which is different from zero alerts. */
  alerts: z.record(kindSchema, z.array(alertRowSchema).nullable()),
});
export type RepoResult = z.infer<typeof repoResultSchema>;

export const repoRowSchema = repoMetaSchema.extend({
  counts: z.record(kindSchema, count.nullable()),
  totalOpen: count,
});
export type RepoRow = z.infer<typeof repoRowSchema>;

/** What a column filter offers: distinct values for text and enum columns, a range for numbers and dates. */
export const facetSchema = z.object({
  values: z.array(z.string()).optional(),
  min: z.string().optional(),
  max: z.string().optional(),
});
export type Facet = z.infer<typeof facetSchema>;

/** One table's facets, by column key. */
export const tableFacetsSchema = z.record(z.string(), facetSchema);

export const kindTotalsSchema = z.object({
  /** False when the feature is enabled on no repository at all. */
  available: z.boolean(),
  open: count,
  critical: count,
  high: count,
  /** Secrets that GitHub reports as still valid. */
  active: count,
});
export type KindTotals = z.infer<typeof kindTotalsSchema>;

export const summarySchema = z.object({
  repoCount: count,
  owners: z.array(z.string()),
  totals: z.record(kindSchema, kindTotalsSchema),
});
export type Summary = z.infer<typeof summarySchema>;

export const snapshotSchema = z.object({
  repos: z.array(repoRowSchema),
  alerts: z.array(alertRowSchema),
  summary: summarySchema,
  facets: z.record(tableIdSchema, tableFacetsSchema),
});
export type Snapshot = z.infer<typeof snapshotSchema>;
