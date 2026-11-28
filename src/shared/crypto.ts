/**
 * AES-256-GCM for GitHub App private keys. The Worker encrypts, the sync job decrypts; both hold CREDENTIALS_KEY.
 * The app id is bound in as additional data, so a ciphertext cannot be moved to another row.
 */

export interface SecretBox {
  iv: string;
  ciphertext: string;
}

export const appAad = (appId: number): string => `github-app:${appId}`;

const toBase64 = (bytes: Uint8Array): string => {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
};
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

async function importKey(keyBase64: string) {
  let raw: Uint8Array<ArrayBuffer> | null = null;
  try {
    raw = fromBase64(keyBase64.trim());
  } catch {
    // reported below
  }
  if (raw?.length !== 32) throw new Error('CREDENTIALS_KEY must be 32 random bytes in base64');
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function encryptSecret(text: string, keyBase64: string, aad: string): Promise<SecretBox> {
  const key = await importKey(keyBase64);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(aad) },
    key,
    new TextEncoder().encode(text),
  );
  return { iv: toBase64(iv), ciphertext: toBase64(new Uint8Array(ciphertext)) };
}

export async function decryptSecret(box: SecretBox, keyBase64: string, aad: string): Promise<string> {
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: fromBase64(box.iv), additionalData: new TextEncoder().encode(aad) },
    await importKey(keyBase64),
    fromBase64(box.ciphertext),
  );
  return new TextDecoder().decode(plain);
}
