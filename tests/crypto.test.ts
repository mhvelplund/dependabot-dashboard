import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { appAad, decryptSecret, encryptSecret } from '../src/shared/crypto.ts';
import { normalizePrivateKey } from '../src/shared/pem.ts';
import { rsaKeys } from './helpers/keys.ts';

const KEY = Buffer.alloc(32, 1).toString('base64');
const OTHER = Buffer.alloc(32, 2).toString('base64');
const { privateKey, publicKey } = rsaKeys();

test('encrypts and decrypts', async () => {
  const box = await encryptSecret(privateKey, KEY, appAad(7));
  assert.ok(!Buffer.from(box.ciphertext, 'base64').toString('latin1').includes('PRIVATE KEY'));
  assert.equal(await decryptSecret(box, KEY, appAad(7)), privateKey);
});

test('a wrong key or another app id cannot decrypt', async () => {
  const box = await encryptSecret(privateKey, KEY, appAad(7));
  await assert.rejects(decryptSecret(box, OTHER, appAad(7)));
  await assert.rejects(decryptSecret(box, KEY, appAad(8)));
});

test('two encryptions of one value differ', async () => {
  const a = await encryptSecret('same', KEY, appAad(1));
  const b = await encryptSecret('same', KEY, appAad(1));
  assert.notEqual(a.iv, b.iv);
  assert.notEqual(a.ciphertext, b.ciphertext);
});

test('rejects a credentials key that is not 32 bytes of base64', async () => {
  for (const key of ['', 'abc', Buffer.alloc(16).toString('base64'), '!!!!']) {
    await assert.rejects(encryptSecret('x', key, appAad(1)), /CREDENTIALS_KEY/, key);
  }
});

test('accepts RSA private keys, PKCS#1 or PKCS#8', () => {
  assert.equal(normalizePrivateKey(privateKey), privateKey);
  const pkcs8 = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  }).privateKey;
  assert.equal(normalizePrivateKey(pkcs8), pkcs8);
});

test('a key pasted with CRLF, blank lines and indentation is accepted', () => {
  const pasted = `\r\n\r\n  ${privateKey.trimEnd().split('\n').join('\r\n  ')}\r\n\r\n`;
  assert.equal(normalizePrivateKey(pasted), privateKey);
});

test('rejects anything else', () => {
  const ec = generateKeyPairSync('ec', {
    namedCurve: 'P-256',
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  }).privateKey;
  const encrypted = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem', cipher: 'aes-256-cbc', passphrase: 'p' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  }).privateKey;
  for (const text of ['', 'garbage', publicKey, ec, encrypted, privateKey.slice(0, 200)]) {
    assert.equal(normalizePrivateKey(text), null, text.slice(0, 40));
  }
});
