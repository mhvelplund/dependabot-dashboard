import type { Column, TableSpec } from '../../shared/columns.ts';
import type { Kind, Summary } from '../../shared/model.ts';
import type { Audience } from '../db/snapshot.ts';
import { formatDate } from './format.ts';
import { html, safeGitHubUrl, type SafeHtml } from './html.ts';

export function alertsSubtitle(summary: Summary, spec: TableSpec, audience: Audience): string {
  const totals = summary.totals[spec.id as Kind];
  if (!totals.available) return 'Not enabled on any repository.';
  const noun = spec.id === 'advisory' ? 'advisories' : 'alerts';
  const singular = spec.id === 'advisory' ? 'advisory' : 'alert';
  const target = spec.id === 'advisory' ? 'advisory' : 'alert';
  const open = `${totals.open} open ${totals.open === 1 ? singular : noun}.`;
  return audience === 'public' ? open : `${open} Each description links to the ${target} on GitHub.`;
}

const dash = html`<span class="muted">—</span>`;
const label = (column: Column, value: unknown): unknown =>
  column.options?.find((o) => o.value === value)?.label ?? value;

export function alertCell(column: Column, row: Record<string, unknown>): SafeHtml {
  const cell = (content: unknown, type = ''): SafeHtml => html`<td class="${type}">${content}</td>`;
  const optional = (value: unknown, type = ''): SafeHtml => cell(value ?? dash, type);
  switch (column.key) {
    case 'title':
      return cell(html`<a href="${safeGitHubUrl(String(row.url))}">${row.title}</a>`, 'title');
    case 'severity':
      return optional(
        row.severity === null ? null : html`<span class="pill sev-${row.severity}">${label(column, row.severity)}</span>`,
      );
    case 'cvss':
      return optional(row.cvss === null ? null : Number(row.cvss).toFixed(1), 'mono');
    case 'repo':
      return cell(row.repo);
    case 'package':
      return optional(row.package, 'mono');
    case 'fix':
      return cell(row.fix_version ?? html`<span class="muted">No fix yet</span>`);
    case 'state':
      return optional(row.state === null ? null : html`<span class="pill plain">${label(column, row.state)}</span>`);
    case 'rule':
      return optional(row.rule_id, 'mono');
    case 'tool':
      return optional(row.tool);
    case 'location':
      return optional(row.location, 'mono');
    case 'validity':
      return optional(
        row.validity === null
          ? null
          : html`<span class="pill ${row.validity === 'active' ? 'sev-critical' : 'plain'}">${label(column, row.validity)}</span>`,
      );
    case 'bypassed':
      return optional(label(column, row.bypassed));
    case 'opened':
      return cell(formatDate(String(row.opened_at)), 'muted date');
    default:
      return optional(row[column.key]);
  }
}

/**
 * A visitor's cells. GitHub shows alerts only to people with access to the repository, so the description is not a
 * link.
 */
export function visitorAlertCell(column: Column, row: Record<string, unknown>): SafeHtml {
  return column.key === 'title' ? html`<td class="title">${row.title}</td>` : alertCell(column, row);
}
