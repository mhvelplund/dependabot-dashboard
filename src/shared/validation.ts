/** Checking the app's own data against its zod schemas. Responses from GitHub and Cloudflare are not covered. */
import type { z } from 'zod';

/** The app's own data does not match its schema. The message names the place, never the value, so it can be logged. */
export class DataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DataError';
  }
}

/** The value as the schema describes it, with unknown fields dropped, or a DataError. */
export function parseOwn<Schema extends z.ZodType>(schema: Schema, value: unknown, what: string): z.output<Schema> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  const path = result.error.issues[0]?.path.join('.') || 'the top level';
  throw new DataError(`${what} failed validation at ${path}`);
}

/** parseOwn for a value stored as JSON text. */
export function parseOwnJson<Schema extends z.ZodType>(schema: Schema, text: string, what: string): z.output<Schema> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new DataError(`${what} is not JSON`);
  }
  return parseOwn(schema, value, what);
}
