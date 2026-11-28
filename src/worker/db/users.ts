/** The sign-in allowlist. `login` compares case-insensitively, as GitHub does. */
import type { D1Database } from '@cloudflare/workers-types';
import { z } from 'zod';
import { parseOwn } from '../../shared/validation.ts';

export const roleSchema = z.enum(['member', 'admin']);
export type Role = z.infer<typeof roleSchema>;

export const userSchema = z.object({
  login: z.string().min(1),
  role: roleSchema,
  /** Null until the first sign-in. */
  githubId: z.int().nullable(),
  addedAt: z.string(),
});
export type User = z.infer<typeof userSchema>;

const SELECT = 'SELECT login, role, github_id AS githubId, added_at AS addedAt FROM users';
const GITHUB_LOGIN = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/;

export async function listUsers(db: D1Database): Promise<User[]> {
  const { results } = await db.prepare(`${SELECT} ORDER BY added_at, login`).all();
  return parseOwn(z.array(userSchema), results, 'The user list');
}

async function findOne(db: D1Database, where: string, value: string | number): Promise<User | null> {
  const row = await db.prepare(`${SELECT} WHERE ${where} = ?`).bind(value).first();
  return parseOwn(userSchema.nullable(), row, 'A user');
}

export const findByGithubId = (db: D1Database, id: number): Promise<User | null> => findOne(db, 'github_id', id);

const findByLogin = (db: D1Database, login: string): Promise<User | null> => findOne(db, 'login', login);

/**
 * The allowlisted user for a verified GitHub identity, or null. The numeric id is bound on first sign-in and wins from
 * then on, so renames keep access and a re-registered username gets none.
 */
export async function signInUser(
  db: D1Database,
  identity: { id: number; login: string },
  bootstrapAdmin: string,
  now: Date,
): Promise<User | null> {
  const { id, login } = identity;
  if (await findByGithubId(db, id)) {
    // Follow a rename, unless another entry already uses the new name.
    await db
      .prepare(
        'UPDATE users SET login = ? WHERE github_id = ? ' +
          'AND NOT EXISTS (SELECT 1 FROM users WHERE login = ? AND github_id IS NOT ?)',
      )
      .bind(login, id, login, id)
      .run();
  } else {
    const listed = await findByLogin(db, login);
    if (listed && listed.githubId !== null) return null;
    if (listed) {
      await db
        .prepare('UPDATE users SET github_id = ?, login = ? WHERE login = ? AND github_id IS NULL')
        .bind(id, login, login)
        .run();
    }
  }

  if (bootstrapAdmin && login.toLowerCase() === bootstrapAdmin.toLowerCase()) {
    const noAdmin = "NOT EXISTS (SELECT 1 FROM users WHERE role = 'admin')";
    await db.prepare(`UPDATE users SET role = 'admin' WHERE github_id = ? AND ${noAdmin}`).bind(id).run();
    await db
      .prepare(
        'INSERT INTO users (login, role, github_id, added_at, added_by) ' +
          `SELECT ?, 'admin', ?, ?, 'bootstrap' WHERE ${noAdmin} ON CONFLICT DO NOTHING`,
      )
      .bind(login, id, now.toISOString())
      .run();
  }
  return findByGithubId(db, id);
}

export async function addUser(
  db: D1Database,
  login: string,
  role: Role,
  addedBy: string,
  now: Date,
): Promise<'added' | 'exists' | 'invalid'> {
  if (!GITHUB_LOGIN.test(login) || (role !== 'member' && role !== 'admin')) return 'invalid';
  const result = await db
    .prepare('INSERT INTO users (login, role, added_at, added_by) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING')
    .bind(login, role, now.toISOString(), addedBy)
    .run();
  return result.meta.changes > 0 ? 'added' : 'exists';
}

/**
 * One statement, so the rules hold even under concurrent requests: the actor is still an admin and is not the target.
 * Together that means at least one admin always remains.
 */
const AS_ADMIN_ON_SOMEONE_ELSE =
  "login = ? AND login <> ? AND EXISTS (SELECT 1 FROM users WHERE login = ? AND role = 'admin')";

export async function setRole(db: D1Database, actor: string, target: string, role: Role): Promise<boolean> {
  const result = await db
    .prepare(`UPDATE users SET role = ? WHERE ${AS_ADMIN_ON_SOMEONE_ELSE}`)
    .bind(role, target, actor, actor)
    .run();
  return result.meta.changes > 0;
}

export async function removeUser(db: D1Database, actor: string, target: string): Promise<boolean> {
  const result = await db
    .prepare(`DELETE FROM users WHERE ${AS_ADMIN_ON_SOMEONE_ELSE}`)
    .bind(target, actor, actor)
    .run();
  return result.meta.changes > 0;
}
