/**
 * API payloads to AlertRow. Each function copies a fixed set of fields, so nothing else GitHub returns (a secret's
 * value in particular) can reach the database.
 */
import type { AlertRow, RepoMeta, Severity } from '../shared/model.ts';

export interface DependabotNode {
  number: number;
  createdAt: string;
  vulnerableRequirements: string | null;
  // GitHub's schema allows either to be missing.
  securityVulnerability: {
    severity: string | null;
    package: { name: string };
    firstPatchedVersion: { identifier: string } | null;
  } | null;
  securityAdvisory: {
    summary: string;
    severity: string | null;
    cvssSeverities: { cvssV3: { score: number } | null; cvssV4: { score: number } | null } | null;
  } | null;
}

export interface CodeScanningAlert {
  number: number;
  created_at: string;
  html_url: string;
  rule: {
    id: string | null;
    name?: string | null;
    description?: string | null;
    severity?: string | null;
    security_severity_level?: string | null;
  };
  tool: { name: string | null };
  most_recent_instance?: { location?: { path?: string; start_line?: number } };
}

export interface SecretScanningAlert {
  number: number;
  created_at: string;
  html_url: string;
  secret_type: string;
  secret_type_display_name?: string | null;
  validity?: string | null;
  push_protection_bypassed?: boolean | null;
}

export interface Advisory {
  ghsa_id: string;
  state: string;
  summary: string;
  severity: string | null;
  html_url: string;
  created_at: string | null;
  updated_at?: string | null;
  cvss_severities?: { cvss_v3?: { score: number | null } | null; cvss_v4?: { score: number | null } | null } | null;
}

const EMPTY = {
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
} satisfies Partial<AlertRow>;

/** One line of text: filter values must survive an HTML form round trip. */
const line = (text: string): string => text.replace(/\s+/g, ' ').trim();

const LEVELS: Record<string, Severity> = {
  critical: 'critical',
  high: 'high',
  medium: 'medium',
  moderate: 'medium',
  low: 'low',
  error: 'error',
  warning: 'warning',
  note: 'note',
};
const severity = (value: string | null | undefined): Severity => LEVELS[value?.toLowerCase() ?? ''] ?? 'unknown';

/** CVSS 4 when GitHub scored it, else CVSS 3; a score of 0 means there is none. */
const score = (...candidates: Array<number | null | undefined>): number | null =>
  candidates.find((value): value is number => typeof value === 'number' && value > 0) ?? null;

export function fromDependabot(repo: RepoMeta, node: DependabotNode): AlertRow {
  const { securityVulnerability: vulnerability, securityAdvisory: advisory } = node;
  // For lockfiles this is the installed version ("= 2.1.0" or "2.1.0"); otherwise the manifest's range.
  const version = line(node.vulnerableRequirements ?? '').replace(/^=\s*/, '');
  return {
    ...EMPTY,
    kind: 'dependabot',
    repo: repo.fullName,
    ref: String(node.number),
    title: line(advisory?.summary || `Dependabot alert ${node.number}`),
    url: `${repo.url}/security/dependabot/${node.number}`,
    openedAt: node.createdAt,
    severity: severity(vulnerability?.severity ?? advisory?.severity),
    cvss: score(advisory?.cvssSeverities?.cvssV4?.score, advisory?.cvssSeverities?.cvssV3?.score),
    package: vulnerability ? [vulnerability.package.name, version].filter(Boolean).join(' ') : null,
    fixVersion: vulnerability?.firstPatchedVersion?.identifier ?? null,
  };
}

export function fromCodeScanning(repo: RepoMeta, alert: CodeScanningAlert): AlertRow {
  const { rule } = alert;
  const location = alert.most_recent_instance?.location;
  return {
    ...EMPTY,
    kind: 'code_scanning',
    repo: repo.fullName,
    ref: String(alert.number),
    title: line(rule.description || rule.name || rule.id || 'Code scanning alert'),
    url: alert.html_url,
    openedAt: alert.created_at,
    severity: severity(rule.security_severity_level ?? rule.severity),
    ruleId: rule.id,
    tool: alert.tool.name,
    location: location?.path ? [location.path, location.start_line].filter(Boolean).join(':') : null,
  };
}

export function fromSecretScanning(repo: RepoMeta, alert: SecretScanningAlert): AlertRow {
  return {
    ...EMPTY,
    kind: 'secret_scanning',
    repo: repo.fullName,
    ref: String(alert.number),
    title: line(alert.secret_type_display_name || alert.secret_type),
    url: alert.html_url,
    openedAt: alert.created_at,
    validity: alert.validity === 'active' || alert.validity === 'inactive' ? alert.validity : 'unknown',
    bypassed: alert.push_protection_bypassed ? 'yes' : 'no',
  };
}

/** Only called for advisories in `triage` or `draft`. */
export function fromAdvisory(repo: RepoMeta, advisory: Advisory): AlertRow {
  return {
    ...EMPTY,
    kind: 'advisory',
    repo: repo.fullName,
    ref: advisory.ghsa_id,
    title: line(advisory.summary),
    url: advisory.html_url,
    openedAt: advisory.created_at ?? advisory.updated_at ?? '',
    severity: severity(advisory.severity),
    cvss: score(advisory.cvss_severities?.cvss_v4?.score, advisory.cvss_severities?.cvss_v3?.score),
    state: advisory.state === 'draft' ? 'draft' : 'triage',
  };
}
