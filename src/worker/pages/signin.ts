import { html, type SafeHtml } from './html.ts';

function simplePage(title: string, body: SafeHtml): SafeHtml {
  return html`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body><main>${body}</main></body></html>`;
}

export const loginPage = (): SafeHtml => simplePage('Sign in', html`<h1>Security Dashboard</h1>`);

export const deniedPage = (): SafeHtml =>
  simplePage('Admin', html`<h1>You don't have access to Admin</h1><a href="/">Back to Overview</a>`);

export const messagePage = (title: string, message: string): SafeHtml =>
  simplePage(title, html`<h1>${title}</h1><p>${message}</p><a href="/">Back to Overview</a>`);
