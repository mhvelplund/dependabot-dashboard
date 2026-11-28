/** The page frame from the mockups: sidebar navigation (a top bar on phones), header and content. */
import { TABLES } from '../../shared/columns.ts';
import type { Summary, TableId } from '../../shared/model.ts';
import type { User } from '../db/users.ts';
import { formatDateTime } from './format.ts';
import { html, type SafeHtml } from './html.ts';

export function renderDocument(title: string, body: SafeHtml): SafeHtml {
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<title>${title} · Security Dashboard</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/app.css">
<script src="/app.js" defer></script>
</head>
<body>
${body}
</body>
</html>`;
}

export const shieldIcon = html`<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#3794ff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l8 3v6c0 4.5-3.2 8-8 9-4.8-1-8-4.5-8-9V6z"></path><path d="M9 12l2 2 4-4"></path></svg>`;

const NAV_LABELS: Record<TableId, string> = {
  repos: 'Overview',
  advisory: 'Security advisories',
  dependabot: 'Dependabot',
  code_scanning: 'Code scanning',
  secret_scanning: 'Secret scanning',
};

function navLink(href: string, label: string, current: boolean, count?: string): SafeHtml {
  return html`<a href="${href}"${current && html` aria-current="page"`}><span>${label}</span>${
    count !== undefined && html`<span class="n">${count}</span>`
  }</a>`;
}

function navigation(user: User, active: TableId | 'admin' | null, summary: Summary | null, showRole: boolean): SafeHtml {
  const count = (id: TableId): string | undefined => {
    if (id === 'repos' || !summary) return undefined;
    return summary.totals[id].available ? String(summary.totals[id].open) : '—';
  };
  return html`<nav class="side" aria-label="Primary">
<div class="brand">${shieldIcon}<span>Security Dashboard</span></div>
<div class="links">${Object.values(TABLES).map((t) => navLink(t.path, NAV_LABELS[t.id], active === t.id, count(t.id)))}</div>
<div class="spacer"></div>
${user.role === 'admin' && html`<div class="links">${navLink('/admin', 'Admin', active === 'admin')}</div>`}
<div class="who"><span class="name">${user.login}</span>${
    showRole && html`<span class="role">${user.role === 'admin' ? 'Admin' : 'Member'}</span>`
  }<form method="post" action="/auth/logout"><button type="submit" class="signout">Sign out</button></form></div>
</nav>`;
}

export function renderLayout(page: {
  title: string;
  user: User;
  active: TableId | 'admin' | null;
  summary: Summary | null;
  content: SafeHtml;
  subtitle?: string;
  syncedAt?: string | null;
  headerExtra?: SafeHtml;
  showRole?: boolean;
}): SafeHtml {
  const header =
    page.subtitle !== undefined &&
    html`<header class="top"><div><h1>${page.title}</h1><p>${page.subtitle}</p></div><div class="status">${
      page.syncedAt && html`<span class="synced">Last synced ${formatDateTime(page.syncedAt)}</span>`
    }${page.headerExtra}</div></header>`;
  return renderDocument(
    page.title,
    html`<div class="app">
${navigation(page.user, page.active, page.summary, page.showRole ?? false)}
<main>${header}${page.content}</main>
</div>`,
  );
}
