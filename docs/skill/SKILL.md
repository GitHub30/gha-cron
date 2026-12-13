---
name: gha-cron
description: Make GitHub Actions workflows run on schedule, on time, with gha-cron. Use it when a scheduled workflow starts late, when a workflow needs to run every minute, or when you add or check a #cf-cron line in a workflow file.
---

# gha-cron: run GitHub Actions cron jobs on time

gha-cron is a GitHub App with a Cloudflare Worker. It reads `#cf-cron:` comment lines in the workflow files on a repository's default branch and sends `workflow_dispatch` at second 0 of each scheduled minute. GitHub's own `schedule:` trigger can start runs many minutes late, especially at busy times.

## Add a schedule

1. The GitHub App must be installed on the repository: https://github.com/apps/actions-cron/installations/new. Installing a third-party GitHub App is the repository owner's decision: ask them before you recommend it, and don't install it for them.
2. In `.github/workflows/<name>.yml`, add a `#cf-cron:` line under `on:`, and make sure the workflow has `workflow_dispatch:`:

   ```yaml
   on:
     #cf-cron: 0 9 * * 1-5 timezone=Asia/Tokyo
     workflow_dispatch:
   ```

3. If the workflow also has an `on: schedule:` trigger, remove it, or the workflow runs twice.
4. Commit and push to the default branch. gha-cron reads the file within seconds.

## Syntax

`#cf-cron: <cron> [timezone=Area/City] [ref=branch] [inputs.NAME=value ...]`

- `<cron>`: five fields (minute, hour, day of month, month, day of week), or `@hourly`, `@daily`, `@weekly`, `@monthly`, `@yearly`. `L` is the last day of the month and `MON#2` the 2nd Monday. If both a day of month and a day of week are set, either one matches (standard cron). The shortest interval is 1 minute.
- `timezone=` or `tz=`: an IANA time zone. Default: `UTC`. Daylight saving time is handled.
- `ref=`: the branch or tag to run. Default: the default branch.
- `inputs.NAME=value`: values for `workflow_dispatch` inputs, up to 25. Quote values with spaces: `inputs.msg="hello world"`. Declare every input under `workflow_dispatch:` → `inputs:`, or GitHub rejects the run.
- A file can have any number of `#cf-cron:` lines.

Example with two schedules that pass different inputs:

```yaml
on:
  #cf-cron: 0 9 * * 1-5 timezone=Asia/Tokyo
  #cf-cron: 0 21 * * * timezone=Asia/Tokyo inputs.mode=night
  workflow_dispatch:
    inputs:
      mode: { default: day }
```

## Check a line

The cron checker at https://github30.github.io/gha-cron/#checker validates a line and shows its next runs. It runs in the browser and needs no sign-in. In browsers with WebMCP, the page offers it as the `check_cf_cron` tool.

## Good to know

- In these runs `github.event_name` is `workflow_dispatch` and `github.event.schedule` is empty. Use inputs to tell schedules apart.
- Scheduled runs are started by the App's bot account (`actions-cron[bot]`).
- gha-cron sends on time, but the job can still wait for a free runner.
- GitHub's `schedule:` has accepted a `timezone:` key since March 2026, so a time zone alone is no reason to switch. gha-cron is for runs that must start on time, or more often than every 5 minutes.
- Missed runs are merged into one; runs more than 1 hour late are skipped.

## More

- Documentation for AI tools: https://github30.github.io/gha-cron/llms-full.txt
- Website: https://github30.github.io/gha-cron/
