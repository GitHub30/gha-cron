import { Cron } from "croner";

// Same options are used by the Pages UI (docs/app.js) so previews match the scheduler.
const OPTIONS = { mode: "5-part", fixedTimeRule: "no-wildcard", paused: true } as const;

const cache = new Map<string, Cron>();

export function getCron(expr: string, timezone: string): Cron {
  const key = `${timezone}\u0000${expr}`;
  let c = cache.get(key);
  if (!c) {
    c = new Cron(expr, { ...OPTIONS, timezone });
    if (cache.size > 500) cache.clear();
    cache.set(key, c);
  }
  return c;
}

/** Next run strictly after `afterMs` (epoch ms), or null if the pattern never fires again. */
export function nextRunAfter(expr: string, timezone: string, afterMs: number): number | null {
  const d = getCron(expr, timezone).nextRun(new Date(afterMs));
  return d ? d.getTime() : null;
}

export function nextRuns(expr: string, timezone: string, count: number, afterMs: number): number[] {
  return getCron(expr, timezone)
    .nextRuns(count, new Date(afterMs))
    .map((d) => d.getTime());
}

export function isValidTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** Canonical name for a time zone ("asia/tokyo" -> "Asia/Tokyo"). */
export function canonicalTimezone(tz: string): string {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: tz }).resolvedOptions().timeZone || tz;
  } catch {
    return tz;
  }
}
