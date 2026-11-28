import { SafeError } from './errors.ts';

export interface Config {
  cloudflareAccountId: string;
  cloudflareApiToken: string;
  d1DatabaseId: string;
  credentialsKey: string;
}

export function loadConfig(env: Record<string, string | undefined>): Config {
  const required = (name: string): string => {
    const value = env[name]?.trim();
    if (!value) throw new SafeError(`Missing environment variable ${name}`);
    return value;
  };
  return {
    cloudflareAccountId: required('CLOUDFLARE_ACCOUNT_ID'),
    cloudflareApiToken: required('CLOUDFLARE_API_TOKEN'),
    d1DatabaseId: required('D1_DATABASE_ID'),
    credentialsKey: required('CREDENTIALS_KEY'),
  };
}
