import { createPrivateKey } from 'node:crypto';

/**
 * The key as clean PEM (LF line ends, no stray whitespace) if it is an unencrypted RSA private key, else null.
 * Text pasted into a textarea arrives with CRLF and often with blank lines.
 */
export function normalizePrivateKey(pem: string): string | null {
  const lines = pem.split('\n').map((line) => line.trim());
  const clean = `${lines.filter(Boolean).join('\n')}\n`;
  if (!clean.startsWith('-----BEGIN ')) return null;
  try {
    return createPrivateKey(clean).asymmetricKeyType === 'rsa' ? clean : null;
  } catch {
    return null;
  }
}
