/** Pages outside the dashboard proper: sign-in, messages and the member's view of Admin. */
import type { User } from '../db/users.ts';
import { html, type SafeHtml } from './html.ts';
import { renderDocument, renderLayout, shieldIcon } from './layout.ts';

const card = (title: string, body: SafeHtml): SafeHtml =>
  renderDocument(
    title,
    html`<main class="solo"><section class="card notice"><div class="brand">${shieldIcon}<span>Security Dashboard</span></div><h1>${title}</h1>${body}</section></main>`,
  );

const signInLink = (next: string, text: string): SafeHtml =>
  html`<a class="bt p signin" href="/auth/login?next=${encodeURIComponent(next)}">${text}</a>`;

export const loginPage = (next: string): SafeHtml =>
  card('Sign in', html`<p>This dashboard is private.</p>${signInLink(next, 'Sign in with GitHub')}`);

export const signInErrorPage = (message: string): SafeHtml =>
  card('Sign-in failed', html`<p>${message}</p><a href="/login">Back to sign-in</a>`);

export const notAllowedPage = (login: string): SafeHtml =>
  card(
    'No access',
    html`<p>The GitHub account <strong>${login}</strong> is not on the allowlist. Ask an admin to add it.</p><a href="/login">Back to sign-in</a>`,
  );

export const messagePage = (title: string, message: string): SafeHtml =>
  card(title, html`<p>${message}</p><a href="/">Back to Overview</a>`);

const lockIcon = html`<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#f48771" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"></rect><path d="M8 11V8a4 4 0 018 0v3"></path></svg>`;

export const deniedPage = (user: User): SafeHtml =>
  renderLayout({
    title: "You don't have access to Admin",
    user,
    active: null,
    summary: null,
    showRole: true,
    content: html`<section class="card notice" aria-label="Access denied">${lockIcon}
<h1>You don't have access to Admin</h1>
<p>Only admins can view or change these settings. Ask an admin to give you the admin role if you need it.</p>
<a href="/">Back to Overview</a>
</section>`,
  });
