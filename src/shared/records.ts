/** The snapshot rows as D1 stores them. Written by publish.ts, read by the Worker's table queries. */
import { z } from 'zod';
import {
  advisoryStateSchema,
  kindSchema,
  severitySchema,
  validitySchema,
  visibilitySchema,
  yesNoSchema,
} from './model.ts';

export const alertRecordSchema = z.object({
  kind: kindSchema,
  repo: z.string(),
  ref: z.string(),
  title: z.string(),
  url: z.string(),
  opened_at: z.string(),
  severity: severitySchema.nullable(),
  severity_rank: z.int().nullable(),
  cvss: z.number().nullable(),
  package: z.string().nullable(),
  fix_version: z.string().nullable(),
  state: advisoryStateSchema.nullable(),
  rule_id: z.string().nullable(),
  tool: z.string().nullable(),
  location: z.string().nullable(),
  validity: validitySchema.nullable(),
  bypassed: yesNoSchema.nullable(),
});
export type AlertRecord = z.infer<typeof alertRecordSchema>;

const openCount = z.int().nonnegative().nullable();

export const repoRecordSchema = z.object({
  full_name: z.string(),
  owner: z.string(),
  visibility: visibilitySchema,
  url: z.string(),
  advisories: openCount,
  dependabot: openCount,
  code_scanning: openCount,
  secret_scanning: openCount,
  total_open: z.int().nonnegative(),
});
export type RepoRecord = z.infer<typeof repoRecordSchema>;
