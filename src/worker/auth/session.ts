/** A session is `base64url(JSON).base64url(HMAC-SHA256)`. It only names the account; the role is read per request. */
import { z } from 'zod';
import { base64urlDecode, base64urlEncode } from '../../shared/base64.ts';

export const sessionSchema = z.object({
  githubId: z.int(),
  /** Expiry, epoch seconds. */
  exp: z.number(),
});
export type SessionPayload = z.infer<typeof sessionSchema>;

export const SESSION_COOKIE = '__Host-session';
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
const MIN_SECRET_LENGTH = 32;

/** Shorter or missing secrets count as not configured: never sign or verify with them. */
export function isUsableSessionSecret(secret: string | undefined): secret is string {
  return typeof secret === 'string' && secret.length >= MIN_SECRET_LENGTH;
}

function hmacKey(secret: string) {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
}

export async function signSession(payload: SessionPayload, secret: string): Promise<string> {
  if (!isUsableSessionSecret(secret)) throw new Error('Session secret is not configured');
  const json = JSON.stringify({ githubId: payload.githubId, exp: payload.exp });
  const body = base64urlEncode(new TextEncoder().encode(json));
  const signature = await crypto.subtle.sign('HMAC', await hmacKey(secret), new TextEncoder().encode(body));
  return `${body}.${base64urlEncode(new Uint8Array(signature))}`;
}

/** The payload, or null on a bad signature, malformed token, unusable secret or `exp <= nowSec`. */
export async function verifySession(token: string, secret: string, nowSec: number): Promise<SessionPayload | null> {
  if (!isUsableSessionSecret(secret)) return null;
  const [body, signatureText, ...rest] = token.split('.');
  if (!body || !signatureText || rest.length > 0) return null;
  const signature = base64urlDecode(signatureText);
  // Canonical encoding only, so a token has exactly one valid spelling.
  if (!signature || base64urlEncode(signature) !== signatureText) return null;
  const valid = await crypto.subtle.verify('HMAC', await hmacKey(secret), signature, new TextEncoder().encode(body));
  if (!valid) return null;
  try {
    const payload = sessionSchema.safeParse(JSON.parse(new TextDecoder().decode(base64urlDecode(body)!)));
    return payload.success && payload.data.exp > nowSec ? payload.data : null;
  } catch {
    return null;
  }
}
