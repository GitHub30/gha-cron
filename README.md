# gha-cron

**English** | [日本語](README.ja.md) | [简体中文](README.zh.md) | [한국어](README.ko.md) | [Tiếng Việt](README.vi.md)

GitHub Actions' `schedule` trigger can start runs tens of minutes late when GitHub is busy, and sometimes doesn't run them at all.
gha-cron is a **GitHub App that sends `workflow_dispatch` from a Cloudflare Workers Cron Trigger**.
Add one `#cf-cron:` comment line to a workflow, and it runs on time.
Because it's a GitHub App, there are no personal access tokens to create or renew.

- Dashboard (GitHub Pages): https://github30.github.io/gha-cron/
- Worker: https://gha-cron.6j.workers.dev

## Usage

In a repository where the App is installed, add `#cf-cron:` lines to a workflow.

```yaml
name: nightly
on:
  #cf-cron: 0 9 * * 1-5 timezone=America/New_York
  #cf-cron: 0 21 * * * timezone=America/New_York inputs.mode=night
  workflow_dispatch:
    inputs:
      mode:
        default: day
jobs:
  run:
    runs-on: ubuntu-latest
    steps:
      - run: echo "mode=${{ inputs.mode }}"
```

- `#cf-cron:` is a YAML comment, so GitHub ignores it and only gha-cron reads it. A file can have any number of these lines.
- The workflow needs a `workflow_dispatch:` trigger (if it has none, the dashboard shows an error).
- As with GitHub's `schedule`, only `.github/workflows/*.yml` and `*.yaml` files on the **default branch** count.
  gha-cron learns about added, changed and deleted files from the push webhook, so changes take effect within seconds.
- If you're moving from `schedule:`, remove `schedule:` so the workflow doesn't run twice.

### Syntax

```
#cf-cron: <cron expression> [options…]
```

| Field | Description |
| --- | --- |
| cron expression | Five fields: minute, hour, day of month, month, day of week (for example `*/15 9-18 * * 1-5`). `@hourly`, `@daily`, `@weekly`, `@monthly`, `@yearly`, `L` (last day of the month) and `MON#2` (2nd Monday) also work. The shortest interval is 1 minute. If you set both a day of month and a day of week, a run happens when either one matches (as in standard cron). |
| `timezone=` / `tz=` | An IANA time zone (such as `Asia/Tokyo`). Default: `UTC`. Daylight saving time is handled. |
| `ref=` | The branch or tag to run. Default: the default branch. |
| `inputs.<name>=<value>` | A value to pass to the workflow's `workflow_dispatch` inputs. You can give several (up to 25). Put values that contain spaces in `"…"`. |

```yaml
#cf-cron: */5 * * * *                                      # every 5 minutes (UTC)
#cf-cron: 30 8 * * * tz=America/New_York                   # every day at 08:30, New York time
#cf-cron: 0 10 * * MON#2 timezone=America/New_York         # 10:00 on the 2nd Monday of the month
#cf-cron: 0 0 L * * timezone=America/New_York ref=release  # 00:00 on the last day of the month, on the release branch
#cf-cron: @daily inputs.target="all users" inputs.dry_run=false
```

The dashboard's [cron checker](https://github30.github.io/gha-cron/#checker) checks a line and previews its next run times (no sign-in needed).

## Dashboard (GitHub Pages)

The dashboard is a static site in `docs/`, generated from the sources in `site/` with `node site/build.mjs` (see [site/README.md](site/README.md), written in Japanese).
It comes in English, Japanese, Chinese (Simplified), Korean and Vietnamese, and on your first visit it opens the page in your browser's language. It also has light and dark modes and works as a PWA (you can install it, and it works offline).

- Installing the GitHub App and signing in with GitHub
- A list of the schedules in every repository you can access (next run, last run, delay, run history and syntax errors)
- "Run now": sends `workflow_dispatch` with the signed-in user's own permissions
- "Resync": reads the workflows again
- The cron checker

When you sign in, your user token is stored only in your browser's localStorage, and it's used only to call the GitHub API and the Worker's API.

## How it works

```
                 push / installation / repository webhooks
 GitHub ───────────────────────────────────────────────▶ Worker  POST /webhook
   ▲                                                      │  queues the repository for sync
   │                                                      ▼
   │                                        fetches workflow files in bulk (GraphQL)
   │                                        → parses #cf-cron → D1 (schedules)
   │
   │   workflow_dispatch (installation token)   Cron Trigger (every minute)
   └────────────────────────────────────────── sends the schedules that are due

 GitHub Pages (docs/) ── user's OAuth token ──▶ Worker  /api/*
```

- **Sync**: when a push to the default branch adds, changes or deletes a file in `.github/workflows/*.yml|yaml`, the repository is rescanned.
  Webhooks also pick up App installs and uninstalls, repositories being added, removed or renamed, default branch changes and so on.
  In case a webhook is missed, there's also a rescan once a day, a check of the repository lists every 6 hours, and a check of the installation list every hour.
- **Dispatch**: the Cron Trigger starts the Worker every minute. It claims each due schedule atomically in D1 before it sends `workflow_dispatch`, so nothing is sent twice.
  It also records the URL of each run's log, using `return_run_details`.
- **Timing**: Cloudflare doesn't fire a `* * * * *` trigger at exactly second 0 of each minute, but at a fixed second for each Worker (for example, second 38 of every minute).
  So when a run is due at second 0 of the next minute, the Worker waits until that moment and then sends it.
  If the Worker stops while it waits, the run is sent the next time the Worker starts, so it's late by the time in between.
- If several runs were missed, for example because the Worker was down, they're merged into one run, and runs more than 1 hour past their time are skipped.
- The run history keeps the latest 20 runs of each schedule.

## Setup

### 1. Worker (already deployed)

The Worker is deployed at https://gha-cron.6j.workers.dev (D1 database `gha-cron`, Cron Trigger `* * * * *`).
To deploy it again in your own Cloudflare account, see [Deploy your own copy](#deploy-your-own-copy).

### 2. Create the GitHub App

1. Open `https://gha-cron.6j.workers.dev/setup?token=<SETUP_TOKEN>` in a browser (`SETUP_TOKEN` is a Worker secret).
2. Enter the App name (it must be unique across GitHub) and the organization name if the App should belong to an organization, choose whether to make the App public, and press 「GitHub で App を作成する」 ("Create the App on GitHub"). The /setup page is in Japanese.
3. On GitHub's confirmation page, press "Create GitHub App". GitHub sends you back to the Worker, which saves the App's ID, private key, webhook secret and client secret in D1.

The App is created with these settings:

| Permission | Used for |
| --- | --- |
| Actions: Read and write | Sending `workflow_dispatch` |
| Contents: Read-only | Reading workflow files |
| Metadata: Read-only | Required by GitHub |

It subscribes to the `push` and `repository` events (installation events are always delivered).
It's also set to sign users in with GitHub when they install it (`request_oauth_on_install`).

### 3. Publish GitHub Pages

In the repository, go to Settings → Pages → Build and deployment. Set Source to "Deploy from a branch", choose the branch that contains `docs/` (for example `main`) and the `/docs` folder, and save.
The Worker's URL is set as `apiBase` in `site/config.mjs`, and the build writes it into each page.

### 4. Install the App

On the dashboard, press "Install the GitHub App", choose the repositories where you want to use cron, and install it.
After you install it, you're signed in and brought back to the dashboard automatically, and the workflows with `#cf-cron:` lines appear in the list.

## Deploy your own copy

```bash
cd worker
npm ci
npx wrangler login
npx wrangler d1 create gha-cron
```

Put the `database_id` it prints into `worker/wrangler.jsonc`, and set `vars.PAGES_URL` to the URL of your GitHub Pages site.
Also change `url`, `apiBase`, the App's URLs and so on in `site/config.mjs` to yours, and rebuild `docs/` with `node site/build.mjs`.

```bash
npm run db:init
npx wrangler deploy
openssl rand -hex 24
npx wrangler secret put SETUP_TOKEN
```

Enter the value from `openssl` as `SETUP_TOKEN`, then create the App from `/setup?token=…`.

- By default, the App's credentials are stored in the `config` table in D1. You can also pass them as Worker secrets (`GITHUB_APP_ID` `GITHUB_APP_SLUG` `GITHUB_APP_NAME` `GITHUB_CLIENT_ID` `GITHUB_CLIENT_SECRET` `GITHUB_PRIVATE_KEY` `GITHUB_WEBHOOK_SECRET`); the secrets then take precedence.
- Origins you add to `ALLOWED_ORIGINS` (comma-separated) can also call the API.
- On a paid plan, raise `SUBREQUEST_LIMIT` to send more dispatches per minute.

## Limits and notes

- On the Cloudflare free plan, one invocation can make at most 50 subrequests, so the Worker can send up to about 40 `workflow_dispatch` calls a minute. Any more are sent the next minute.
- The Cron Trigger starts on time, but the job it starts may still have to wait for a free runner on GitHub.
- In runs started by `workflow_dispatch`, `github.event_name` is `workflow_dispatch` and `github.event.schedule` isn't available. If you need values, pass them with `inputs.<name>=`.
- Dispatches are sent with the App's installation token, so the actor is the App's bot.

## Development

```bash
cd worker
npm ci
npm test
npm run typecheck
npm run test:e2e
```

- `npm test`: unit tests (vitest) for the parser, the cryptographic helpers and the cron descriptions
- `npm run test:e2e`: starts `wrangler dev` and a mock GitHub server, and tests the whole flow: creating the App, webhooks, sync, the per-minute dispatch, the API and OAuth
- `npm run demo`: stops part-way through the E2E test and leaves a demo Worker running, connected to the mock GitHub. Run `python3 -m http.server 8000 -d docs` at the repository root and open `http://localhost:8000/?api=http://127.0.0.1:8799#access_token=ghu_user` to try the dashboard as a signed-in user (`?api=` only works when the page is opened on localhost; the user name and avatar aren't shown, because they can't be fetched from the real GitHub API)
- `npm run build:ui`: bundles `worker/src/browser.ts` (the parser and the cron calculations) into `docs/vendor/cf-cron.js`, so that the Worker and the dashboard use the same parser. Run it whenever you change the parser

### Directory layout

```
site/                 Source of the GitHub Pages site (node site/build.mjs generates docs/)
  build.mjs           Writes the pages, manifest, service worker, sitemap, llms.txt and more
  config.mjs          Settings such as URLs
  i18n/               Translations (en, ja, zh, ko, vi)
  src/                app.js, style.css, sw.js, svg.mjs (icons), SKILL.md
  render-images.cjs   Renders the icons, OGP images and PWA screenshots (Playwright)
docs/                 Files published on GitHub Pages (generated; only the qiita/ images are kept by hand)
  vendor/cf-cron.js   Generated from worker/src/browser.ts
worker/
  schema.sql          D1 schema
  wrangler.jsonc      Worker settings (Cron Trigger, D1, variables)
  src/
    index.ts          Routing and the Cron Trigger handler
    scheduler.ts      Per-minute dispatch and periodic housekeeping
    sync.ts           Workflow sync (bulk GraphQL fetches, sync queue)
    webhook.ts        Webhook handling
    parse.ts          #cf-cron parser
    cron.ts           Next-run calculation (croner)
    github.ts         GitHub API (App JWT, installation token, dispatch)
    auth.ts           Sign-in with GitHub (OAuth)
    api.ts            API for the dashboard
    setup.ts          Creating the GitHub App (manifest flow)
  test/               Unit and E2E tests
```

### Worker API

| Method and path | Description |
| --- | --- |
| `GET /health` | Health check |
| `GET /api/config` | App information (install URL and so on) |
| `GET /api/installations` | The installations, repositories and schedules the signed-in user can access (requires `Authorization: Bearer <user token>`) |
| `POST /api/repositories/:id/sync` | Resync a repository (sign-in required) |
| `POST /api/schedules/:id/dispatch` | Run now (sign-in required; sent with the user's own permissions) |
| `POST /webhook` | GitHub App webhook (the signature is verified) |
| `GET /auth/login` `GET /auth/callback` `POST /auth/logout` | Sign-in with GitHub |
| `GET /setup` `GET /setup/callback` | Create the GitHub App (requires `SETUP_TOKEN`) |
