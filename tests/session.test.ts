import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCookies, serializeCookie } from '../src/worker/auth/cookies.ts';
import { SESSION_COOKIE, signSession, verifySession } from '../src/worker/auth/session.ts';

const SECRET = 'a'.repeat(40);
const payload = { githubId: 42, exp: 2000 };

test('round-trips', async () => {
  assert.deepEqual(await verifySession(await signSession(payload, SECRET), SECRET, 1000), payload);
});

test('rejects tampered, foreign, expired and malformed tokens', async () => {
  const token = await signSession(payload, SECRET);
  const forged = Buffer.from(JSON.stringify({ githubId: 1, exp: 2000 })).toString('base64url');
  assert.equal(await verifySession(`${forged}.${token.split('.')[1]}`, SECRET, 1000), null);
  assert.equal(await verifySession(token, 'b'.repeat(40), 1000), null);
  assert.equal(await verifySession(token, SECRET, 2000), null);
  for (const junk of ['', 'a', 'a.b.c', '!!.??', `${token}x`]) {
    assert.equal(await verifySession(junk, SECRET, 1000), null, junk);
  }
});

test('never signs or verifies with a short or missing secret', async () => {
  await assert.rejects(signSession(payload, 'short'));
  await assert.rejects(signSession(payload, ''));
  const token = await signSession(payload, SECRET);
  assert.equal(await verifySession(token, '', 1000), null);
});

test('the cookie is host-bound, HttpOnly, Secure and SameSite=Lax', () => {
  assert.equal(SESSION_COOKIE, '__Host-session');
  const cookie = serializeCookie(SESSION_COOKIE, 'v', { maxAge: 60, path: '/' });
  assert.equal(cookie, '__Host-session=v; Max-Age=60; Path=/; HttpOnly; Secure; SameSite=Lax');
  assert.deepEqual(parseCookies('a=1; b=2; a=3'), { a: '1', b: '2' });
});
