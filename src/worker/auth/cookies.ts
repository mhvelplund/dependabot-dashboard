/** Parses a `Cookie` request header. The first occurrence of a name wins. */
export function parseCookies(header: string | null): Record<string, string> {
  const cookies: Record<string, string> = {};
  for (const part of (header ?? '').split(';')) {
    const equals = part.indexOf('=');
    if (equals <= 0) continue;
    const name = part.slice(0, equals).trim();
    if (name && !(name in cookies)) cookies[name] = part.slice(equals + 1).trim();
  }
  return cookies;
}

/** A `Set-Cookie` value. Always HttpOnly, Secure and SameSite=Lax. */
export function serializeCookie(name: string, value: string, options: { maxAge: number; path: string }): string {
  return `${name}=${value}; Max-Age=${options.maxAge}; Path=${options.path}; HttpOnly; Secure; SameSite=Lax`;
}
