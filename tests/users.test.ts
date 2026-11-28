import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addUser, findByGithubId, listUsers, removeUser, setRole, signInUser } from '../src/worker/db/users.ts';
import { testDb } from './helpers/db.ts';

const NOW = new Date('2026-11-28T08:00:00Z');
const db = () => testDb().d1;
const signIn = (d: ReturnType<typeof db>, id: number, login: string, bootstrap = '') =>
  signInUser(d, { id, login }, bootstrap, NOW);

test('bootstrap admin only while no admin exists', async () => {
  const d = db();
  const first = await signIn(d, 10, 'Boss', 'boss');
  assert.equal(first?.role, 'admin');
  assert.equal(first?.githubId, 10);
  await setRoleDirectly(d, 'Boss', 'member');
  await addUser(d, 'other', 'admin', 'Boss', NOW);
  assert.equal((await signIn(d, 10, 'Boss', 'boss'))?.role, 'member', 'an admin exists, so no re-promotion');
});

async function setRoleDirectly(d: ReturnType<typeof db>, login: string, role: string) {
  await d.prepare('UPDATE users SET role = ? WHERE login = ?').bind(role, login).run();
}

test('bootstrap promotes an existing member when there is no admin', async () => {
  const d = db();
  await addUser(d, 'boss', 'member', 'x', NOW);
  assert.equal((await signIn(d, 10, 'boss', 'BOSS'))?.role, 'admin');
});

test('an empty bootstrap setting never matches', async () => {
  const d = db();
  assert.equal(await signIn(d, 10, 'anyone', ''), null);
  assert.deepEqual(await listUsers(d), []);
});

test('unknown login is refused', async () => {
  const d = db();
  await addUser(d, 'known', 'member', 'x', NOW);
  assert.equal(await signIn(d, 11, 'stranger', 'boss'), null);
});

test('casing differs: allowlist OctoCat, GitHub octocat signs in', async () => {
  const d = db();
  await addUser(d, 'OctoCat', 'member', 'x', NOW);
  const user = await signIn(d, 12, 'octocat');
  assert.equal(user?.role, 'member');
  assert.equal(user?.login, 'octocat');
  assert.equal((await listUsers(d)).length, 1);
});

test('adding the same login in another casing is refused', async () => {
  const d = db();
  assert.equal(await addUser(d, 'OctoCat', 'member', 'x', NOW), 'added');
  assert.equal(await addUser(d, 'octocat', 'admin', 'x', NOW), 'exists');
});

test('rejects names GitHub cannot have', async () => {
  const d = db();
  for (const login of ['', ' ', '-a', 'a b', 'a/b', '<x>', 'a'.repeat(40)]) {
    assert.equal(await addUser(d, login, 'member', 'x', NOW), 'invalid', JSON.stringify(login));
  }
  assert.equal(await addUser(d, 'ok', 'root' as 'admin', 'x', NOW), 'invalid');
});

test('first sign-in binds the id and the same login with another id is refused', async () => {
  const d = db();
  await addUser(d, 'dev', 'member', 'x', NOW);
  assert.equal((await signIn(d, 13, 'dev'))?.githubId, 13);
  assert.equal(await signIn(d, 14, 'dev'), null);
  assert.equal(await signIn(d, 14, 'dev', 'dev'), null, 'not even as the bootstrap admin');
});

test('a renamed account keeps access by id', async () => {
  const d = db();
  await addUser(d, 'before', 'member', 'x', NOW);
  await signIn(d, 15, 'before');
  assert.equal((await signIn(d, 15, 'after'))?.login, 'after');
  assert.equal((await findByGithubId(d, 15))?.login, 'after');
});

test('a rename onto a name already listed keeps the old row name', async () => {
  const d = db();
  await addUser(d, 'before', 'member', 'x', NOW);
  await signIn(d, 15, 'before');
  await addUser(d, 'after', 'admin', 'x', NOW);
  const user = await signIn(d, 15, 'after');
  assert.equal(user?.login, 'before');
  assert.equal(user?.role, 'member');
});

test('setRole and removeUser refuse to act on yourself', async () => {
  const d = db();
  await addUser(d, 'alice', 'admin', 'x', NOW);
  assert.equal(await setRole(d, 'alice', 'ALICE', 'member'), false);
  assert.equal(await removeUser(d, 'Alice', 'alice'), false);
  assert.equal((await listUsers(d))[0]?.role, 'admin');
});

test('only an admin can change others', async () => {
  const d = db();
  await addUser(d, 'alice', 'admin', 'x', NOW);
  await addUser(d, 'bob', 'member', 'x', NOW);
  await addUser(d, 'carol', 'member', 'x', NOW);
  assert.equal(await setRole(d, 'bob', 'carol', 'admin'), false);
  assert.equal(await removeUser(d, 'bob', 'carol'), false);
  assert.equal(await setRole(d, 'alice', 'bob', 'admin'), true);
  assert.equal(await removeUser(d, 'alice', 'carol'), true);
  assert.equal((await listUsers(d)).length, 2);
});

test('a demoted actor cannot change others, so one admin always remains', async () => {
  const d = db();
  await addUser(d, 'alice', 'admin', 'x', NOW);
  await addUser(d, 'bob', 'admin', 'x', NOW);
  assert.equal(await setRole(d, 'alice', 'bob', 'member'), true);
  assert.equal(await setRole(d, 'bob', 'alice', 'member'), false);
  assert.equal(await removeUser(d, 'bob', 'alice'), false);
  assert.equal((await listUsers(d)).filter((u) => u.role === 'admin').length, 1);
});
