/** The Admin page from the mockup, with one credential row per GitHub App. */
import type { Summary } from '../../shared/model.ts';
import type { AppSummary } from '../db/apps.ts';
import type { User } from '../db/users.ts';
import { formatDate, formatDateTime } from './format.ts';
import { html, type SafeHtml } from './html.ts';
import { renderLayout } from './layout.ts';

/** Everything the page can say after an action; the address only ever carries the code. */
export const MESSAGES: Record<string, { text: string; error?: boolean }> = {
  'app-added': { text: 'GitHub App saved. Press Sync now on the Overview page to load its alerts.' },
  'app-replaced': { text: 'Private key replaced. Run a sync to check it.' },
  'app-kept': { text: 'Nothing changed: the saved key was kept.' },
  'app-removed': { text: 'GitHub App removed. Its alerts disappear at the next sync.' },
  'bad-app-id': { text: 'The App ID must be a number.', error: true },
  'key-required': { text: 'A new App ID needs its private key.', error: true },
  'bad-key': { text: 'That is not an unencrypted RSA private key in PEM format.', error: true },
  'not-configured': { text: 'CREDENTIALS_KEY is not configured on the server.', error: true },
  'user-added': { text: 'User added.' },
  'user-exists': { text: 'That user is already listed.', error: true },
  'user-invalid': { text: 'Enter a valid GitHub username and role.', error: true },
  'role-changed': { text: 'Role changed.' },
  'user-removed': { text: 'User removed.' },
  'public-on': { text: 'Public access is on.' },
  'public-off': { text: 'Public access is off.' },
  'public-invalid': { text: 'Choose whether public access is on or off.', error: true },
  refused: { text: 'That change was refused. You cannot change your own role or remove yourself.', error: true },
};

const crown = html`<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8l4 4 4-6 4 6 4-4-1.5 10h-13z"></path><path d="M5.5 21h13"></path></svg>`;

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

function syncResult(app: AppSummary): SafeHtml {
  const when = app.syncedAt ? formatDateTime(app.syncedAt) : '';
  if (app.syncStatus === 'ok') return html`<span class="good">OK, ${when}</span>`;
  if (app.syncStatus === 'error') return html`<span class="bad">Failed, ${when}: ${app.syncMessage}</span>`;
  return html`<span class="muted">Not yet synced</span>`;
}

function appsSection(apps: AppSummary[]): SafeHtml {
  const rows = apps.map(
    (app) => html`<tr>
<td class="strong">${app.accountLogin ?? html`<span class="muted">—</span>`}</td>
<td class="mono">${app.appId}</td>
<td class="muted">${formatDate(app.savedAt)} by ${app.savedBy}</td>
<td>${syncResult(app)}</td>
<td class="end"><form method="post" action="/admin/apps/${app.appId}/remove"><button type="submit" class="remove" aria-label="Remove GitHub App ${app.appId}">Remove</button></form></td>
</tr>`,
  );
  return html`<section class="card settings" aria-label="GitHub App credentials">
<div class="intro"><h2>GitHub App credentials</h2>
<p>One private GitHub App per user or organization, used to read alerts. A private key is write-only: once saved it is never shown again.</p></div>
<form class="credentials" method="post" action="/admin/apps">
<label class="fld">App ID<input class="in" type="text" name="app_id" inputmode="numeric" placeholder="e.g. 123456" autocomplete="off" required></label>
<label class="fld">Private key (PEM)<textarea class="in" name="private_key" placeholder="Leave blank to keep the saved key" autocomplete="off" spellcheck="false"></textarea></label>
<div class="actions"><span class="muted">Use a saved App ID to replace its key.</span><button type="submit" class="bt p">Save credentials</button></div>
</form>
${
  apps.length > 0 &&
  html`<div class="scroll"><table class="data apps"><thead><tr><th scope="col">Account</th><th scope="col">App ID</th><th scope="col">Key saved</th><th scope="col">Last sync</th><th scope="col" class="end">Access</th></tr></thead><tbody>${rows}</tbody></table></div>`
}
</section>`;
}

function userRow(row: User, me: User): SafeHtml {
  const isMe = same(row.login, me.login);
  const admin = row.role === 'admin';
  const path = `/admin/users/${encodeURIComponent(row.login)}`;
  const label = isMe
    ? "Admin. You can't remove your own admin role"
    : admin
      ? 'Admin. Click to make member'
      : 'Member. Click to make admin';
  const button = html`<button type="${isMe ? 'button' : 'submit'}" class="crown ${admin ? 'on' : 'off'}" aria-pressed="${String(admin)}"${isMe && html` disabled`} aria-label="${label}" title="${label}">${crown}</button>`;
  return html`<tr>
<td><div class="user"><span class="strong">${row.login}</span>${
    isMe
      ? html`${button}<span class="you">You</span>`
      : html`<form method="post" action="${path}/role"><input type="hidden" name="role" value="${admin ? 'member' : 'admin'}">${button}</form>`
  }</div></td>
<td class="muted">${formatDate(row.addedAt)}</td>
<td class="end">${
    isMe
      ? html`<span class="muted">—</span>`
      : html`<form method="post" action="${path}/remove"><button type="submit" class="remove" aria-label="Remove ${row.login}">Remove</button></form>`
  }</td>
</tr>`;
}

function usersSection(users: User[], me: User): SafeHtml {
  return html`<section class="card settings" aria-label="Users">
<div class="intro"><h2>Users</h2><p>Members can view the dashboard. Admins can also change these settings.</p>
<form class="add-user" method="post" action="/admin/users">
<label class="fld grow">GitHub username<input class="in" type="text" name="username" placeholder="octocat" autocomplete="off" required></label>
<label class="fld role">Role<select class="in" name="role"><option value="member">Member</option><option value="admin">Admin</option></select></label>
<button type="submit" class="bt p">Add user</button>
</form></div>
<div class="scroll"><table class="data people"><thead><tr><th scope="col">User</th><th scope="col">Added</th><th scope="col" class="end">Access</th></tr></thead>
<tbody>${users.map((row) => userRow(row, me))}</tbody></table></div>
<p class="footnote">A gold crown means admin; a dashed grey crown means member. Click a crown to toggle the role. Your own crown is locked.</p>
</section>`;
}

function publicSection({ on, hasData }: PublicAccess): SafeHtml {
  return html`<section class="card settings" aria-label="Public access">
<div class="intro"><h2>Public access</h2>
<p>Lets anyone see the Overview and Dependabot alerts of public repositories without signing in. GitHub itself shows these alerts only to people with access to the repository. A repository you make private stays visible here until the next sync.</p></div>
<form class="public-mode" method="post" action="/admin/public-mode"><input type="hidden" name="public" value="${on ? 'off' : 'on'}"><button type="submit" class="switch" role="switch" aria-checked="${String(on)}" aria-label="Public access"><span></span></button><span>${
    on ? 'On: anyone can see public repositories.' : 'Off: only signed-in users can see the dashboard.'
  }</span></form>
${!hasData && html`<p class="footnote">No public data yet. It appears after the next sync.</p>`}
</section>`;
}

export interface PublicAccess {
  on: boolean;
  /** False until a sync has written a public copy. */
  hasData: boolean;
}

export function adminPage(page: {
  user: User;
  apps: AppSummary[];
  users: User[];
  summary: Summary | null;
  publicAccess: PublicAccess;
  message: string | null;
}): SafeHtml {
  const message = page.message !== null && Object.hasOwn(MESSAGES, page.message) ? MESSAGES[page.message]! : null;
  const notice =
    message &&
    html`<p class="card banner${message.error && ' error'}" role="status">${message.text}</p>`;
  return renderLayout({
    title: 'Admin',
    subtitle: 'Only admins can see and change these settings.',
    user: page.user,
    active: 'admin',
    summary: page.summary,
    showRole: true,
    content: html`${notice}${appsSection(page.apps)}${usersSection(page.users, page.user)}${publicSection(page.publicAccess)}`,
  });
}
