/**
 * Writes wrangler.jsonc from environment variables, so no account's domain or database id is committed.
 * Used by `npm run config` locally and by the deploy workflow.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function renderConfig(env: Record<string, string | undefined>): Record<string, unknown> {
  const domain = env.DOMAIN?.trim();
  return {
    name: 'security-dashboard',
    main: 'src/worker/index.ts',
    compatibility_date: '2026-09-01',
    compatibility_flags: ['nodejs_compat'],
    workers_dev: !domain,
    ...(domain && { routes: [{ pattern: domain, custom_domain: true }] }),
    assets: { directory: './public', binding: 'ASSETS' },
    d1_databases: [
      {
        binding: 'DB',
        database_name: 'security-dashboard',
        database_id: env.D1_DATABASE_ID || 'local',
        migrations_dir: 'migrations',
      },
    ],
    vars: {
      BOOTSTRAP_ADMIN: env.BOOTSTRAP_ADMIN ?? '',
      SYNC_REPOSITORY: env.SYNC_REPOSITORY || env.GITHUB_REPOSITORY || '',
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const target = new URL('../wrangler.jsonc', import.meta.url);
  writeFileSync(target, `${JSON.stringify(renderConfig(process.env), null, 2)}\n`);
  console.log('Wrote wrangler.jsonc');
}
