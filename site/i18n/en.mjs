// English: the source text. The other languages translate these keys one to one.
// Markup in values: `code`, **strong**, *em*, [text](url). {name} are placeholders.
export default {
  code: "en",
  htmlLang: "en",
  intl: "en-US",
  ogLocale: "en_US",
  name: "English",
  flag: "us",
  tz: "America/New_York",
  langNames: { en: "English", ja: "Japanese", zh: "Chinese (Simplified)", ko: "Korean", vi: "Vietnamese" },
  langMenu: { label: "Language" },
  skip: "Skip to content",
  copy: "Copy",
  copied: "Copied",
  copyFailed: "Couldn't copy",

  meta: {
    title: "gha-cron: run GitHub Actions cron jobs on time",
    description:
      "GitHub Actions schedule: runs often start late. gha-cron sends workflow_dispatch at second 0 of the scheduled minute. Any time zone, 1-minute interval.",
    ogImageAlt: "gha-cron: run GitHub Actions cron on time. A #cf-cron line in a workflow file.",
    appDescription:
      "A GitHub App with a Cloudflare Worker that reads #cf-cron comments in your GitHub Actions workflows and sends workflow_dispatch on schedule, at second 0 of the minute.",
  },
  nav: { label: "Main", checker: "Checker", how: "How it works", guide: "Guide", faq: "FAQ" },
  theme: { system: "Theme: system", light: "Theme: light", dark: "Theme: dark" },
  signIn: { long: "Sign in with GitHub", short: "Sign in" },

  hero: {
    eyebrow: "GitHub App · Cloudflare Workers",
    title: "Run GitHub Actions cron *on time*",
    lead:
      "GitHub's `schedule:` trigger often starts runs many minutes late. gha-cron reads a `#cf-cron:` comment in your workflow and sends `workflow_dispatch` at second 0 of the scheduled minute, from a Cloudflare Worker.",
    install: "Install the GitHub App",
    try: "Try the cron checker",
    signIn: "Already installed? [Sign in with GitHub]({login}) to see your schedules.",
    codeLabel: "Example workflow with a #cf-cron line",
    raceSlow: "median 25 min 56 s late",
    raceFast: "sent at second 0",
    raceSource:
      "`schedule:` delay from a [10-day measurement]({bakeOff}) in August 2026. With either trigger, a job can still wait for a free runner.",
  },

  features: {
    kicker: "Why gha-cron",
    title: "Schedules you can rely on",
    items: [
      {
        icon: "clock",
        title: "On the minute",
        text: "The Worker runs every minute and waits for second 0 before it sends `workflow_dispatch`. You can schedule every minute; `schedule:` allows every 5 minutes at most.",
      },
      {
        icon: "globe",
        title: "Your time zone",
        text: "Add `timezone=` with any IANA zone, such as `Europe/Berlin`. Daylight saving time is handled. Without it, times are in UTC.",
      },
      {
        icon: "shield",
        title: "No tokens to manage",
        text: "It's a GitHub App with short-lived tokens and three permissions: Actions: write, Contents: read and Metadata: read. No personal access tokens or secrets.",
      },
      {
        icon: "pulse",
        title: "History and delays",
        text: "Sign in to see each schedule's next run, last result, how late it was sent and its last 20 runs, with links to the logs.",
      },
    ],
  },

  dash: { title: "Your schedules", showAll: "Show repositories without cron", reload: "Reload", addRepos: "Add repositories" },

  checker: {
    kicker: "No sign-in needed",
    title: "Cron checker",
    lead: "Check a `#cf-cron:` line and preview its next runs. It runs in your browser and sends nothing.",
    example: "0 9 * * 1-5 timezone=America/New_York",
    button: "Check",
    hint: "A cron expression, then optional `timezone=`, `ref=` and `inputs.NAME=value`. Times are shown in the schedule's time zone.",
    runs: "Next 8 runs",
    noscript: "Turn on JavaScript to see the next runs.",
    snippet: "Workflow snippet",
  },

  how: {
    kicker: "How it works",
    title: "Set up in three steps",
    lead: "Your workflow stays a normal GitHub Actions workflow. gha-cron only adds the clock.",
    steps: [
      {
        title: "Install the GitHub App",
        text: "Choose the repositories. gha-cron reads their workflow files and starts workflows; the App has no write access to your code.",
      },
      {
        title: "Add a `#cf-cron:` line",
        text: "Put it under `on:`, next to `workflow_dispatch:`. It's a YAML comment, so GitHub ignores it and only gha-cron reads it.",
      },
      {
        title: "Push to the default branch",
        text: "A push webhook makes gha-cron read the file within seconds. From then on, the Worker sends `workflow_dispatch` on schedule.",
      },
    ],
    underTitle: "Under the hood",
    under: [
      "A Cloudflare Worker with a Cron Trigger (`* * * * *`) claims each due schedule in a D1 database before sending, so a run is never sent twice.",
      "Cloudflare starts the Worker at a fixed second of each minute. When a run is due at the next minute, the Worker waits until second 0 and sends it then.",
      "Missed runs, for example during an outage, are merged into one run. Runs more than 1 hour late are skipped.",
      "Webhooks keep the list current (pushes, installs, renamed repositories, changed default branches), and a daily rescan catches anything missed.",
      "On the free Cloudflare plan, the Worker sends about 40 dispatches a minute. Any more are sent the next minute.",
    ],
  },

  guide: {
    kicker: "Guide",
    title: "Write a #cf-cron line",
    lead: "One line per schedule. Write as many as you like in one workflow file.",
    exampleTitle: "Example",
    notes: [
      "The workflow needs a `workflow_dispatch:` trigger. Without it, the dashboard shows an error.",
      "Like `schedule:`, only workflow files on the **default branch** count: `.github/workflows/*.yml` and `*.yaml`.",
      "Moving from `schedule:`? Delete the `schedule:` block, or the workflow runs twice.",
      "In these runs, `github.event_name` is `workflow_dispatch` and `github.event.schedule` is empty. Pass values with `inputs.NAME=` instead.",
    ],
    syntaxTitle: "Syntax",
    syntax: "#cf-cron: <cron> [timezone=Area/City] [ref=branch] [inputs.NAME=value …]",
    table: [
      {
        k: "cron",
        v: "Five fields: minute, hour, day of month, month, day of week, such as `*/15 9-18 * * 1-5`. You can also use `@hourly`, `@daily`, `@weekly`, `@monthly`, `@yearly`, `L` (last day of the month) and `MON#2` (2nd Monday). If you set both a day of month and a day of week, either one matches, as in standard cron.",
      },
      { k: "`timezone=` or `tz=`", v: "An IANA time zone, such as `Asia/Tokyo`. Default: `UTC`. Daylight saving time is handled." },
      { k: "`ref=`", v: "The branch or tag to run. Default: the default branch." },
      {
        k: "`inputs.NAME=value`",
        v: "Values for the workflow's `workflow_dispatch` inputs, up to 25. Quote values with spaces: `inputs.msg=\"hello world\"`. Declare each input in the workflow, or GitHub rejects the run.",
      },
    ],
    examplesTitle: "More examples",
    examplesHead: ["Line", "Meaning"],
  },

  compare: {
    kicker: "Comparison",
    title: "gha-cron and GitHub's schedule trigger",
    lead: "Both start the same workflows on GitHub's runners. The difference is who keeps the time.",
    head: ["Feature", "GitHub `schedule:`", "gha-cron"],
    rows: [
      ["Start time", "Often late. In a 10-day test in August 2026: median 25 min 56 s, worst more than 10 hours.", false, "`workflow_dispatch` is sent at second 0 of the scheduled minute. The dashboard shows each run's delay.", true],
      ["Busy times", "Delays are worst at times of high load, such as the start of every hour, and queued jobs may be dropped.", false, "The Worker sends at the scheduled second, whatever the load on GitHub's scheduler.", true],
      ["Shortest interval", "5 minutes", false, "1 minute", true],
      ["Time zones", "`timezone:` (since March 2026)", true, "`timezone=` with any IANA zone", true],
      ["Inactive public repositories", "Scheduled workflows are disabled after 60 days without activity.", false, "Not affected: the workflow has no `schedule:` trigger.", true],
      ["Run history", "Runs in the Actions tab, without the delay", false, "Next run, delay and the last 20 runs on the dashboard", true],
    ],
    sources:
      "Sources: [GitHub Docs: schedule]({ghDocsSchedule}), [GitHub Changelog, March 2026]({ghChangelogTz}), [Joseph Lorenzo Hall, “A Small Bake-Off for Unreliable GitHub Scheduling”]({bakeOff}).",
  },

  faq: {
    kicker: "FAQ",
    title: "Questions and answers",
    items: [
      {
        q: "Why does my GitHub Actions schedule run late?",
        a: [
          "GitHub queues scheduled runs and starts them when it can. Its documentation says runs may be delayed at times of high load, especially at the start of every hour, and that queued jobs may be dropped.",
          "In a 10-day test in August 2026, `schedule:` runs started a median of 25 min 56 s late, and the worst one started more than 10 hours late ([measurements]({bakeOff})).",
        ],
      },
      {
        q: "How does gha-cron start workflows on time?",
        a: [
          "A Cloudflare Worker runs every minute. When a schedule is due, it waits until second 0 and calls GitHub's `workflow_dispatch` API for that workflow, so the run doesn't wait in the queue for scheduled runs.",
          "Like any job, it can still wait for a free runner.",
        ],
      },
      {
        q: "What do I change in my workflow?",
        a: [
          "Add a `#cf-cron:` line under `on:`, make sure the workflow has a `workflow_dispatch:` trigger, and push it to the default branch. For example: `#cf-cron: 0 9 * * 1-5 timezone=America/New_York`.",
          "If the workflow also has `schedule:`, remove it, or it runs twice.",
        ],
      },
      {
        q: "Can I run a workflow every minute?",
        a: [
          "Yes: `#cf-cron: * * * * *`. GitHub's `schedule:` runs at most every 5 minutes.",
          "Check your Actions minutes: in private repositories each job is billed as at least one minute, so a job every minute uses at least 1,440 minutes a day.",
        ],
      },
      {
        q: "How do time zones and daylight saving time work?",
        a: [
          "Add `timezone=` (or `tz=`) with an IANA name, such as `timezone=Europe/London`. Times follow that zone's clock, including daylight saving time changes. Without it, times are in UTC.",
        ],
      },
      {
        q: "Which permissions does the GitHub App ask for?",
        a: [
          "Actions: write (to start workflows), Contents: read (to read workflow files) and Metadata: read. It receives push and repository events so it notices changed workflows.",
          "You choose the repositories it can see. It has no write access to code, issues or repository settings. Actions: write would also let it cancel, re-run or delete workflow runs and turn workflows on or off, and Contents: read covers every file in those repositories; gha-cron only reads workflow files and sends `workflow_dispatch`.",
        ],
      },
      {
        q: "Where is my sign-in token stored?",
        a: [
          "Only in your browser's local storage. It arrives in the URL fragment, which browsers don't send to servers, and it's only used for the dashboard's calls to the GitHub API and the gha-cron Worker. Signing out revokes it at GitHub.",
          "Scheduled runs don't use it. The Worker uses the GitHub App's short-lived installation tokens.",
        ],
      },
      {
        q: "Who is shown as the actor of the runs?",
        a: ["Scheduled runs are started by the GitHub App, so the actor is its bot account, `actions-cron[bot]`. Runs you start with “Run now” on the dashboard use your own account."],
      },
      {
        q: "What happens if a run is missed?",
        a: [
          "If the Worker couldn't run, for example during an outage, the missed runs of a schedule are merged into one run. Runs more than 1 hour late are skipped and shown as skipped in the history.",
        ],
      },
      {
        q: "Can I pass inputs or run another branch?",
        a: [
          "Yes. `inputs.NAME=value` passes `workflow_dispatch` inputs (up to 25; quote values with spaces), and `ref=` picks a branch or tag. Declare each input under `workflow_dispatch:` in the workflow.",
        ],
      },
      {
        q: "Does it work with private repositories?",
        a: ["Yes. Install the GitHub App on them, and they work the same way."],
      },
      {
        q: "Can I run my own copy?",
        a: [
          "Yes. The [source code]({repo}) is on GitHub: a Cloudflare Worker with a D1 database, and this site. Deploy the Worker, open its `/setup` page to create your own GitHub App, and point the site at your Worker.",
        ],
      },
    ],
  },

  cta: {
    title: "Make your schedules punctual",
    text: "Install the GitHub App, add one comment line, and push.",
    install: "Install the GitHub App",
    source: "View the source",
  },

  footer: {
    tagline: "Runs your GitHub Actions workflows on schedule, on time, from a Cloudflare Worker.",
    project: "Project",
    source: "Source code",
    app: "GitHub App",
    llms: "llms.txt (for AI tools)",
    article: "Article (Japanese)",
    installApp: "Install this site as an app",
    languages: "Languages",
    updated: "Updated {date}",
    trademark: "GitHub and GitHub Actions are trademarks of GitHub, Inc. Cloudflare is a trademark of Cloudflare, Inc. gha-cron is not affiliated with either.",
  },

  // Strings used by app.js. Plurals: { one, other } (Intl.PluralRules).
  app: {
    valid: "Valid",
    error: "Error",
    yourTime: "Your time: {time}",
    signOut: "Sign out",
    signedOut: "Signed out.",
    account: "Signed in as {login}. Open GitHub profile",
    signedIn: "Signed in",
    installed: "GitHub App installed. Reading your workflows…",
    loginFailed: "Couldn't sign in.",
    loginCancelled: "Sign-in was cancelled.",
    loginIgnored: "This sign-in didn't start in this browser, so it was not used.",
    revokeFailed: "Signed out here, but GitHub could not revoke the sign-in. You can revoke it on GitHub:",
    revokeLink: "Authorized GitHub Apps",
    expired: "Your sign-in has expired.",
    signInAgain: "Sign in again",
    cannotConnect: "Can't reach the gha-cron Worker ({url}).",
    loading: "Loading…",
    noInstall: "The GitHub App isn't installed on any of your accounts yet.",
    install: "Install the GitHub App",
    allRepos: "All repositories",
    selectedRepos: "Selected repositories",
    repoCount: { one: "{n} repository", other: "{n} repositories" },
    suspended: "Suspended",
    installSettings: "Installation settings",
    hiddenRepos: { one: "{n} repository without cron is hidden.", other: "{n} repositories without cron are hidden." },
    partial: "Only some repositories are shown because there are many.",
    noCronYet: "No workflow has a #cf-cron line yet. Add one (see the guide below) and push it.",
    noCronRepo: "No workflow with a #cf-cron line.",
    readingWorkflows: "Reading workflows…",
    private: "Private",
    archived: "Archived",
    branchTitle: "The branch that runs (the default branch)",
    syncError: "Sync error",
    syncPending: "Waiting to sync",
    synced: "Synced {time}",
    resync: "Resync",
    resyncTitle: "Read the workflow files again now",
    syncing: "Syncing…",
    resynced: "Resynced {repo}.",
    resyncFailed: "Couldn't resync: {error}",
    unknownError: "unknown error",
    colWorkflow: "Workflow",
    colSchedule: "Schedule",
    colNext: "Next run",
    colLast: "Last run",
    colActions: "Actions",
    runNow: "Run now",
    runNowTitle: "Send workflow_dispatch now, as you",
    noWrite: "You don't have write access to this repository.",
    fixFirst: "Fix the error to run it.",
    confirmRun: "Run {file} in {repo} now?",
    started: "Started.",
    openLog: "Open the run log",
    runFailed: "Couldn't run it: {error}",
    noUpcoming: "No upcoming runs",
    laterRuns: "Later runs",
    history: "History ({n})",
    manual: "manual",
    late: "{d} late",
    log: "Log",
    runLog: "Run log",
    notRunYet: "Not run yet",
    noScheduledRunYet: "No scheduled run yet",
    ok: "Succeeded",
    skipped: "Skipped",
    failed: "Failed",
    activeSchedules: "Active schedules",
    errorSchedules: "Schedules with errors",
    nextUp: "Next: {name}",
    avgDelay: { one: "Average delay (last run)", other: "Average delay (last {n} runs)" },
    server: {
      signInRequired: "Please sign in.",
      sessionExpired: "Your sign-in has expired. Please sign in again.",
      appNotConfigured: "The GitHub App isn't set up yet (/setup on the Worker).",
      noRepoAccess: "You can't access this repository.",
      repoNotFound: "Repository not found. Check that the GitHub App is installed on it.",
      scheduleNotFound: "Schedule not found.",
      scheduleHasError: "This schedule has an error: {error}",
      defaultBranchUnknown: "The default branch is unknown. Resync the repository.",
      repoAccessFailed: "Can't access the repository: {error}",
      skipSuspended: "Skipped: the installation is suspended.",
      skipArchived: "Skipped: the repository is archived.",
      skipLate: "Skipped: more than 1 hour past the scheduled time.",
      busy: "Too much to do at once, so the Worker stopped part-way. Wait a moment and reload.",
    },
  },
};
