# Setup

Read this when: you deploy your own copy or change what a deployment needs. Covers: `.github/workflows`,
`scripts/render-config.ts`

Everything here is done once. Afterwards the data syncs daily, and with a
[release app](#releases-and-automatic-deployment) each release deploys.

## You need

- A GitHub account, and this repository as your own copy (fork it, or push a clone to a new repository). The default
  branch must be `main`. A fork starts with GitHub Actions switched off: open its **Actions** tab, enable workflows,
  and enable the **Sync** workflow so its schedule runs.
- A Cloudflare account (the free plan is enough). For your own domain, its zone must be on Cloudflare. Without one,
  your account needs a `workers.dev` subdomain (Cloudflare dashboard → Workers & Pages).
- [mise](https://mise.jdx.dev/). Then, in the clone:

```bash
mise install
npm ci
wrangler login
gh auth login
```

Run the commands below in the clone, in a shell with mise activated (or prefix them with `mise exec --`).

## 1. Database

```bash
wrangler d1 create security-dashboard
```

Copy the `database_id` it prints. If Wrangler offers to add it to a config file, decline: the config is generated.

## 2. Repository variables

| Variable         | Value                                                                                         |
|------------------|-----------------------------------------------------------------------------------------------|
| `D1_DATABASE_ID` | The id from step 1. Deploy and Sync do nothing until it is set.                               |
| `DOMAIN`         | Optional, for example `dashboard.example.com`. Without it the app is served on `workers.dev`. |

```bash
gh variable set D1_DATABASE_ID
gh variable set DOMAIN            # only if you use your own domain
```

From now on the daily sync is switched on. A run before step 7 is finished fails without changing anything.

## 3. Repository secrets

Create a Cloudflare API token (dashboard → My Profile → API Tokens → Create Token → Custom token) with:

- Account · Workers Scripts · Edit
- Account · D1 · Edit
- Zone · Workers Routes · Edit, for your domain's zone (only if you set `DOMAIN`)

If a deploy still reports a missing permission, start instead from the **Edit Cloudflare Workers** template and add
D1 Edit.

```bash
gh secret set BOOTSTRAP_ADMIN          # your GitHub username; it becomes the first admin
gh secret set CLOUDFLARE_API_TOKEN
gh secret set CLOUDFLARE_ACCOUNT_ID    # shown in the Cloudflare dashboard sidebar
gh secret set NTFY_TOPIC               # optional: ntfy.sh topic for sync failure alerts
```

## 4. First deploy

```bash
gh workflow run deploy.yml
gh run watch
```

Note the address: your `DOMAIN`, or the `workers.dev` URL in the log of the deploy step. Called `<address>` below. A new
custom domain can take a few minutes to get its certificate. Signing in does not work yet.

## 5. OAuth App (sign-in)

GitHub → Settings → Developer settings → **OAuth Apps** → New OAuth App.

- Homepage URL: `https://<address>`
- Redirect URI (older forms call it "Authorization callback URL"): `https://<address>/auth/callback`

Create it, then generate a client secret. The app asks for no scopes.

## 6. Token that starts syncs

GitHub → Settings → Developer settings → **Fine-grained tokens** → Generate new token.

- Resource owner: the owner of your dashboard repository
- Repository access: **Only select repositories** → your dashboard repository, nothing else
- Repository permissions: **Actions: Read and write**

Note the expiry date; "Sync now" stops working when it passes.

## 7. Worker secrets

```bash
openssl rand -base64 48 | wrangler secret put SESSION_SECRET --name security-dashboard

# The same value must be stored in both places: the Worker encrypts App keys, the sync job decrypts them.
key=$(openssl rand -base64 32)
printf %s "$key" | wrangler secret put CREDENTIALS_KEY --name security-dashboard
printf %s "$key" | gh secret set CREDENTIALS_KEY
unset key

wrangler secret put GITHUB_CLIENT_ID --name security-dashboard       # from step 5
wrangler secret put GITHUB_CLIENT_SECRET --name security-dashboard   # from step 5
wrangler secret put DISPATCH_TOKEN --name security-dashboard         # from step 6
```

Open `https://<address>` and sign in as `BOOTSTRAP_ADMIN`.

## 8. One GitHub App per account

Repeat for your user account and for each organization whose repositories you want to see. Each App is private, so
nobody else can install it.

1. Open the new App form:
   - User account: `https://github.com/settings/apps/new`
   - Organization: `https://github.com/organizations/<org>/settings/apps/new`
2. Fill in:
   - A name (unique on GitHub) and Homepage URL `https://<address>`
   - **Webhook: untick "Active"**
   - **Repository permissions, all Read-only:** Code scanning alerts, Dependabot alerts, Metadata (set automatically),
     Repository security advisories, Secret scanning alerts. Nothing else, and no organization or account permissions.
   - Where can this GitHub App be installed: **Only on this account**
3. Create it. Note the **App ID**, then **Generate a private key**, which downloads a `.pem` file.
4. **Install App** → install it on that same account → **All repositories**.
5. In the dashboard, Admin → GitHub App credentials: paste the App ID and the whole `.pem` file, and save. Then delete
   the downloaded file.

## 9. First sync

Overview → **Sync now**. It takes a few minutes. Afterwards Admin shows each App's account and "OK". Add other users on
the same page.

## Public access (optional)

Off by default. An admin can switch on **Public access** in Admin, so that anyone with the address sees the Overview and
Dependabot alerts of your public repositories without signing in. GitHub itself does not show those alerts to the
public: read [what it exposes](auth.md#public-access) first. After an upgrade that introduces it, run one sync before
there is anything to show.

## Releases and automatic deployment

On a push to `main`, the **Release** workflow runs the checks. If the commits call for a new version (see
[development.md](development.md#releases)), it tags it, creates a GitHub release (a pre-release while the version is
0.x) and deploys that tag. Other commits are deployed with the next release.

It acts as a GitHub App of yours, so that it can push the version commit:

1. Create a GitHub App as in step 8 (webhook off), but with **Contents: Read and write** as its only chosen permission.
   Keep it separate from the Apps that read alerts.
2. Generate a private key, and install the App on your dashboard repository.
3. Store the App's **Client ID** and key, then delete the downloaded file:

```bash
gh variable set COMMITIZEN_CI_CLIENT_ID
gh secret set COMMITIZEN_CI_PRIVATE_KEY < private-key.pem
```

If a branch rule protects `main`, let the App bypass it.

Without the App, nothing is released and you deploy by hand with `gh workflow run deploy.yml`. If a run fails after
pushing a version, re-run its failed jobs: a missing release is then created, and the deployment is tried again. A
release can also be deployed with `gh workflow run deploy.yml --ref v<version>`.

## Troubleshooting

| Symptom                                                           | Cause and fix                                                                                                                                              |
|-------------------------------------------------------------------|------------------------------------------------------------------------------------------------------------------------------------------------------------|
| Admin shows `… Resource not accessible by integration (HTTP 403)` | A permission is missing. Add it in the App's settings, then **accept the new permissions** on the installation.                                            |
| Admin shows `The App is not installed on its owner account`       | Do step 8.4.                                                                                                                                               |
| Admin shows `The saved key cannot be decrypted`                   | The two `CREDENTIALS_KEY` values differ. Repeat that part of step 7 and paste the keys again.                                                              |
| "Sync status unavailable" or "Could not start the sync"           | `DISPATCH_TOKEN` expired or lacks Actions write, or the Sync workflow is disabled.                                                                         |
| The daily sync stopped                                            | GitHub disables schedules in public repositories after 60 days without activity: Actions → Sync → Enable workflow.                                         |
| Dependabot shows "—" although GitHub lists alerts                 | Check the App's Dependabot alerts permission and that the installation has accepted it, then sync again.                                                   |
| A feature shows "—"                                               | Not enabled for that repository. Code and secret scanning on private repositories need paid GitHub products; advisories exist only on public repositories. |

## Rotating secrets

- **App private key:** generate a new key in the App's settings, save it in Admin under the same App ID, sync, then
  delete the old key on GitHub.
- **`CREDENTIALS_KEY`:** set the new value in both places (step 7), then paste every App key again.
- **`SESSION_SECRET`:** setting a new one signs everyone out.
- **`DISPATCH_TOKEN`:** regenerate it on GitHub and `wrangler secret put` it again.
- **Release app key:** generate a new key, `gh secret set COMMITIZEN_CI_PRIVATE_KEY` with it, then delete the old key on
  GitHub.

## Free-tier limits worth knowing

Workers: 100,000 requests a day, 10 ms CPU per request. D1: 5 million rows read and 100,000 written a day (a sync writes
about two rows per alert and repository, and two more for each in the public copy). With public access on, visitors use
the same request and read quotas. GitHub Actions is free for public repositories; a private copy uses its monthly
minutes.
