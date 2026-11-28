import { generateKeyPairSync } from 'node:crypto';

/** A throwaway RSA key pair in the PKCS#1 form GitHub hands out. */
export const rsaKeys = () =>
  generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
