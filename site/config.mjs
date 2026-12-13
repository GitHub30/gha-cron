// Settings for the GitHub Pages site. Change these when you deploy your own copy,
// then run `node site/build.mjs` (see site/README.md).

export const SITE = {
  /** Where docs/ is served, with a trailing slash. */
  url: "https://github30.github.io/gha-cron/",
  /** The Worker (see worker/wrangler.jsonc). */
  apiBase: "https://gha-cron.6j.workers.dev",
  /** The GitHub REST API (the dashboard reads the signed-in user's name and avatar from it). */
  githubApi: "https://api.github.com",
  /** The GitHub App created by /setup on the Worker (GET /api/config reports these). */
  appUrl: "https://github.com/apps/actions-cron",
  appName: "Actions Cron",
  installUrl: "https://github.com/apps/actions-cron/installations/new",
  repoUrl: "https://github.com/GitHub30/gha-cron",
  author: { name: "GitHub30", url: "https://github.com/GitHub30" },
  /** Shown as "Updated" and used for dateModified / lastmod. Bump it when the content changes. */
  updated: "2026-12-13",
  published: "2026-12-13",
  /** Japanese article about gha-cron. */
  articleUrl: "https://qiita.com/yangguofu/items/342fef54005135eff728",
};

/** Sources quoted on the page. */
export const SOURCES = {
  ghDocsSchedule: "https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule",
  ghDocsDispatch: "https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_dispatch",
  ghChangelogTz: "https://github.blog/changelog/2026-03-19-github-actions-late-march-2026-updates/",
  bakeOff: "https://josephhall.org/blog/small-bake-off/",
};

/** UI languages. The first one is served at the site root and is the x-default. */
export const LANGS = ["en", "ja", "zh", "ko", "vi"];
