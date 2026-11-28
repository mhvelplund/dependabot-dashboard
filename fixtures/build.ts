/** Helpers for sample data. All names are placeholders. */
import type { AlertRow, Kind, RepoResult } from '../src/shared/model.ts';

type Fields = Partial<AlertRow> & Pick<AlertRow, 'kind' | 'repo' | 'ref' | 'title' | 'openedAt'>;

const PATHS: Record<Kind, string> = {
  advisory: 'security/advisories',
  dependabot: 'security/dependabot',
  code_scanning: 'security/code-scanning',
  secret_scanning: 'security/secret-scanning',
};

export function alert(fields: Fields): AlertRow {
  return {
    url: `https://github.com/${fields.repo}/${PATHS[fields.kind]}/${fields.ref}`,
    severity: null,
    cvss: null,
    package: null,
    fixVersion: null,
    state: null,
    ruleId: null,
    tool: null,
    location: null,
    validity: null,
    bypassed: null,
    ...fields,
  };
}

export function repository(fullName: string, visibility: RepoResult['visibility'], alerts: AlertRow[]): RepoResult {
  const of = (kind: Kind) => alerts.filter((a) => a.repo === fullName && a.kind === kind);
  return {
    fullName,
    owner: fullName.split('/')[0]!,
    visibility,
    url: `https://github.com/${fullName}`,
    alerts: {
      advisory: of('advisory'),
      dependabot: of('dependabot'),
      code_scanning: of('code_scanning'),
      secret_scanning: of('secret_scanning'),
    },
  };
}

/** `2026-<month>-<day>` at noon UTC. */
export const on = (month: number, day: number): string =>
  `2026-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T12:00:00Z`;
