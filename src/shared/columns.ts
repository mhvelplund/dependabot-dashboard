/**
 * The one description of every table. The sync job uses `value` to build filter facets; the Worker uses the rest to
 * render headers, parse query strings and write SQL. `value` and `sql` must agree.
 */
import { KINDS, PUBLIC_KINDS, type AlertRow, type Kind, type RepoRow, type TableId } from './model.ts';

export type ColumnType = 'text' | 'enum' | 'number' | 'date';

export interface Option {
  value: string;
  label: string;
  /** Offered in the filter only when the data contains it. */
  optional?: boolean;
}

export interface Column {
  /** Query-string parameter name. */
  key: string;
  label: string;
  type: ColumnType;
  /** SQL expression. Only ever taken from this file, never from a request. */
  sql: string;
  sortSql?: string;
  step?: number;
  options?: readonly Option[];
  value: (row: AlertRow | RepoRow) => string | number | null;
}

export interface TableSpec {
  id: TableId;
  path: string;
  title: string;
  columns: Column[];
  defaultSort: { key: string; dir: 'asc' | 'desc' };
}

/** The column of the repos table that holds each kind's open-alert count. */
export const REPO_COUNT_COLUMNS: Record<Kind, string> = {
  advisory: 'advisories',
  dependabot: 'dependabot',
  code_scanning: 'code_scanning',
  secret_scanning: 'secret_scanning',
};

type AlertGetter = (row: AlertRow) => string | number | null;
const fromAlert = (get: AlertGetter) => (row: AlertRow | RepoRow) => get(row as AlertRow);

const option = (value: string, label: string, optional = false): Option => ({ value, label, optional });

const BASE_SEVERITIES = [
  option('critical', 'Critical'),
  option('high', 'High'),
  option('medium', 'Medium'),
  option('low', 'Low'),
];

function severity(extra: Option[] = []): Column {
  return {
    key: 'severity',
    label: 'Severity',
    type: 'enum',
    sql: 'severity',
    sortSql: 'severity_rank',
    options: [...BASE_SEVERITIES, ...extra, option('unknown', 'Unknown', true)],
    value: fromAlert((a) => a.severity),
  };
}

const title = (label: string): Column => ({
  key: 'title',
  label,
  type: 'text',
  sql: 'title',
  value: fromAlert((a) => a.title),
});

const repo: Column = { key: 'repo', label: 'Repository', type: 'text', sql: 'repo', value: fromAlert((a) => a.repo) };

const cvss: Column = {
  key: 'cvss',
  label: 'CVSS',
  type: 'number',
  sql: 'cvss',
  step: 0.1,
  value: fromAlert((a) => a.cvss),
};

const opened: Column = {
  key: 'opened',
  label: 'Opened',
  type: 'date',
  sql: 'opened_at',
  value: fromAlert((a) => a.openedAt),
};

function text(key: string, label: string, sql: string, get: AlertGetter): Column {
  return { key, label, type: 'text', sql, value: fromAlert(get) };
}

function choice(key: string, label: string, options: Option[], get: AlertGetter): Column {
  return { key, label, type: 'enum', sql: key, options, value: fromAlert(get) };
}

function count(key: string, label: string, kind: Kind): Column {
  const value = (row: AlertRow | RepoRow) => (row as RepoRow).counts[kind];
  return { key, label, type: 'number', sql: REPO_COUNT_COLUMNS[kind], step: 1, value };
}

const NEWEST_FIRST = { key: 'opened', dir: 'desc' } as const;

export const TABLES: Record<TableId, TableSpec> = {
  repos: {
    id: 'repos',
    path: '/',
    title: 'Overview',
    columns: [
      { key: 'repo', label: 'Repository', type: 'text', sql: 'full_name', value: (row) => (row as RepoRow).fullName },
      {
        key: 'visibility',
        label: 'Visibility',
        type: 'enum',
        sql: 'visibility',
        options: [option('private', 'Private'), option('public', 'Public'), option('internal', 'Internal', true)],
        value: (row) => (row as RepoRow).visibility,
      },
      count('advisories', 'Advisories', 'advisory'),
      count('dependabot', 'Dependabot', 'dependabot'),
      count('code_scanning', 'Code scanning', 'code_scanning'),
      count('secrets', 'Secrets', 'secret_scanning'),
    ],
    // `total` is the one sort key without a column: repositories with the most open alerts first.
    defaultSort: { key: 'total', dir: 'desc' },
  },
  advisory: {
    id: 'advisory',
    path: '/advisories',
    title: 'Security advisories',
    columns: [
      title('Advisory'),
      severity(),
      cvss,
      repo,
      choice('state', 'State', [option('triage', 'Triage'), option('draft', 'Draft')], (a) => a.state),
      opened,
    ],
    defaultSort: NEWEST_FIRST,
  },
  dependabot: {
    id: 'dependabot',
    path: '/dependabot',
    title: 'Dependabot alerts',
    columns: [
      title('Alert'),
      severity(),
      cvss,
      repo,
      text('package', 'Package', 'package', (a) => a.package),
      text('fix', 'Fix available', "COALESCE(fix_version,'No fix yet')", (a) => a.fixVersion ?? 'No fix yet'),
      opened,
    ],
    defaultSort: NEWEST_FIRST,
  },
  code_scanning: {
    id: 'code_scanning',
    path: '/code-scanning',
    title: 'Code scanning alerts',
    columns: [
      title('Alert'),
      severity([option('error', 'Error', true), option('warning', 'Warning', true), option('note', 'Note', true)]),
      repo,
      text('rule', 'Rule', 'rule_id', (a) => a.ruleId),
      text('tool', 'Tool', 'tool', (a) => a.tool),
      text('location', 'Location', 'location', (a) => a.location),
      opened,
    ],
    defaultSort: NEWEST_FIRST,
  },
  secret_scanning: {
    id: 'secret_scanning',
    path: '/secret-scanning',
    title: 'Secret scanning alerts',
    columns: [
      title('Secret type'),
      choice(
        'validity',
        'Validity',
        [option('active', 'Active'), option('inactive', 'Inactive'), option('unknown', 'Unknown')],
        (a) => a.validity,
      ),
      repo,
      choice(
        'bypassed',
        'Push protection bypassed',
        [option('yes', 'Yes'), option('no', 'No')],
        (a) => a.bypassed,
      ),
      opened,
    ],
    defaultSort: NEWEST_FIRST,
  },
};

/** An Overview column that counts a kind visitors may not see. */
const countsHiddenKind = (column: Column): boolean =>
  KINDS.some((kind) => !PUBLIC_KINDS.includes(kind) && REPO_COUNT_COLUMNS[kind] === column.sql);

/** The tables visitors who are not signed in may open, with only the columns the public copy has data for. */
export const PUBLIC_TABLES: Partial<Record<TableId, TableSpec>> = {
  repos: { ...TABLES.repos, columns: TABLES.repos.columns.filter((c) => !countsHiddenKind(c)) },
  ...Object.fromEntries(PUBLIC_KINDS.map((kind) => [kind, TABLES[kind]])),
};
