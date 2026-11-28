import { z } from 'zod';
import { SafeError } from './errors.ts';

const required = z.string().trim().min(1);

const environmentSchema = z.object({
  CLOUDFLARE_ACCOUNT_ID: required,
  CLOUDFLARE_API_TOKEN: required,
  D1_DATABASE_ID: required,
  CREDENTIALS_KEY: required,
});

export interface Config {
  cloudflareAccountId: string;
  cloudflareApiToken: string;
  d1DatabaseId: string;
  credentialsKey: string;
}

export function loadConfig(env: Record<string, string | undefined>): Config {
  const parsed = environmentSchema.safeParse(env);
  if (!parsed.success) throw new SafeError(`Missing environment variable ${parsed.error.issues[0]!.path.join('.')}`);
  const values = parsed.data;
  return {
    cloudflareAccountId: values.CLOUDFLARE_ACCOUNT_ID,
    cloudflareApiToken: values.CLOUDFLARE_API_TOKEN,
    d1DatabaseId: values.D1_DATABASE_ID,
    credentialsKey: values.CREDENTIALS_KEY,
  };
}
