# Security Dashboard

A private dashboard of open GitHub security alerts across your user account and organizations: security advisories,
Dependabot, code scanning and secret scanning. It runs on Cloudflare's free tier, and a GitHub Actions workflow fetches
the data.

- An overview with totals and a per-repository table, and one sortable, filterable table per alert type. Every view has
  its own bookmarkable URL, and every alert links to GitHub for signed-in users.
- GitHub sign-in with an allowlist and two roles: members view, admins manage users and credentials.
- Optional public access, off by default: anyone can see the Dependabot alerts of your public repositories, and nothing
  else.
- Reads alerts through your own private GitHub Apps (read-only permissions), one per account. Their keys are stored
  encrypted.
- Syncs daily, or when an admin presses **Sync now**.
- No framework. [zod](https://zod.dev) is the only runtime dependency.

## Documentation

Start at [docs/index.md](docs/index.md). To run your own copy, follow [docs/setup.md](docs/setup.md): nothing in this
repository is tied to a particular account or domain.

## Try it locally

```bash
mise install && npm ci
cp .dev.vars.example .dev.vars   # fill in the two generated secrets
npm run db:local && npm run dev
```

Then open <http://localhost:8787/dev/login?user=you> and <http://localhost:8787/dev/seed> for sample data.

## License

[MIT](LICENSE). The bundled fonts are under the SIL Open Font License (see `public/fonts`).
