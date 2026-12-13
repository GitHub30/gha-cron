import { loadApp, type AppConfig } from "./config";
import { nextRunAfter } from "./cron";
import { BudgetExceeded, Ctx, type Env } from "./env";
import { appJwt, dispatchWorkflow, forgetInstallationToken, installationToken, takeTokenWrites, type DispatchResult } from "./github";
import { processSyncQueue, reconcileInstallation, reconcileInstallations } from "./sync";

/** A run whose time passed more than this long ago is recorded as skipped instead of dispatched late. */
export const MISSED_RUN_GRACE_MS = 60 * 60_000;
export const RUNS_KEPT_PER_SCHEDULE = 20;

interface DueRow {
  id: number;
  repository_id: number;
  workflow_path: string;
  cron: string;
  timezone: string;
  ref: string | null;
  inputs: string | null;
  next_run_at: number;
  full_name: string;
  default_branch: string | null;
  archived: number;
  installation_id: number;
  suspended: number;
  access_token: string | null;
  access_token_expires_at: number | null;
}

export interface TickResult {
  due: number;
  dispatched: number;
  failed: number;
  skipped: number;
  synced: number;
  subrequests: number;
}

type DispatchCounts = Pick<TickResult, "due" | "dispatched" | "failed" | "skipped">;

/** Longest wait for the next minute boundary. Anything longer means a simulated time (tests): don't wait. */
const MAX_BOUNDARY_WAIT_MS = 60_000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function addCounts(into: TickResult, c: DispatchCounts): void {
  into.due += c.due;
  into.dispatched += c.dispatched;
  into.failed += c.failed;
  into.skipped += c.skipped;
}

/** Called by the Cron Trigger every minute. */
export async function tick(env: Env, scheduledTime: number): Promise<TickResult> {
  const ctx = new Ctx(env);
  const result: TickResult = { due: 0, dispatched: 0, failed: 0, skipped: 0, synced: 0, subrequests: 0 };
  const app = await loadApp(ctx);
  if (!app) return result;

  let onTime: { ctx: Ctx; done: Promise<DispatchCounts> } | null = null;
  try {
    // Runs already due (normally none: the previous tick dispatched them at the minute boundary).
    addCounts(result, await dispatchDue(ctx, app, scheduledTime));
    onTime = await startBoundaryDispatch(ctx, app, scheduledTime);
  } catch (e) {
    console.error("dispatch failed", e);
  }
  try {
    result.synced = (await processSyncQueue(ctx, app)).synced;
  } catch (e) {
    if (!(e instanceof BudgetExceeded)) console.error("sync failed", e);
  }
  try {
    await maintenance(ctx, app, scheduledTime);
  } catch (e) {
    if (!(e instanceof BudgetExceeded)) console.error("maintenance failed", e);
  }
  if (onTime) {
    try {
      addCounts(result, await onTime.done);
    } catch (e) {
      console.error("on-time dispatch failed", e);
    }
  }
  result.subrequests = ctx.used + (onTime?.ctx.used ?? 0);
  return result;
}

/**
 * Cloudflare starts a `* * * * *` trigger at a fixed second inside each minute (hh:mm:38, say), not at hh:mm:00.
 * So when runs are due at the next minute boundary, set their budget aside, wait for the boundary inside this
 * invocation and dispatch them on time. If the invocation dies while waiting, the next tick dispatches them late.
 */
async function startBoundaryDispatch(
  ctx: Ctx,
  app: AppConfig,
  scheduledTime: number,
): Promise<{ ctx: Ctx; done: Promise<DispatchCounts> } | null> {
  const boundary = Math.ceil(scheduledTime / 60_000) * 60_000;
  if (boundary === scheduledTime) return null;
  const due = await ctx.first<{ n: number; i: number }>(
    `SELECT COUNT(*) AS n, COUNT(DISTINCT r.installation_id) AS i
     FROM schedules s JOIN repositories r ON r.id = s.repository_id
     WHERE s.next_run_at IS NOT NULL AND s.next_run_at <= ?1`,
    boundary,
  );
  if (!due?.n) return null;
  // select + claim batch + result batch + one dispatch per run + one token per installation (+1 spare)
  const sub = ctx.split(due.n + due.i + 4);
  const done = (async () => {
    const wait = boundary - Date.now();
    if (wait > 0 && wait <= MAX_BOUNDARY_WAIT_MS) await sleep(wait);
    return dispatchDue(sub, app, boundary);
  })();
  return { ctx: sub, done };
}

export async function dispatchDue(ctx: Ctx, app: AppConfig, scheduledTime: number): Promise<DispatchCounts> {
  const out = { due: 0, dispatched: 0, failed: 0, skipped: 0 };
  // select (1) + claim batch (1) + result batch (1) + tokens + dispatches
  const maxRows = Math.max(0, ctx.remaining - 4);
  if (maxRows === 0) return out;
  const rows = await ctx.all<DueRow>(
    `SELECT s.id, s.repository_id, s.workflow_path, s.cron, s.timezone, s.ref, s.inputs, s.next_run_at,
            r.full_name, r.default_branch, r.archived, r.installation_id,
            i.suspended, i.access_token, i.access_token_expires_at
     FROM schedules s
     JOIN repositories r ON r.id = s.repository_id
     JOIN installations i ON i.id = r.installation_id
     WHERE s.next_run_at IS NOT NULL AND s.next_run_at <= ?1
     ORDER BY s.next_run_at
     LIMIT ?2`,
    scheduledTime,
    maxRows,
  );
  out.due = rows.length;
  if (rows.length === 0) return out;

  // Decide what fits in the remaining budget (each dispatch = 1, each new token = 1).
  const t = Date.now();
  const selected: (DueRow & { action: "dispatch" | "skip"; reason?: string })[] = [];
  const tokenNeeded = new Set<number>();
  let cost = 2; // claim batch + result batch
  for (const r of rows) {
    let action: "dispatch" | "skip" = "dispatch";
    let reason: string | undefined;
    if (r.suspended) [action, reason] = ["skip", "インストールが一時停止中のためスキップしました"];
    else if (r.archived) [action, reason] = ["skip", "リポジトリがアーカイブされているためスキップしました"];
    else if (scheduledTime - r.next_run_at > MISSED_RUN_GRACE_MS) [action, reason] = ["skip", "実行予定時刻を1時間以上過ぎていたためスキップしました"];
    let extra = action === "dispatch" ? 1 : 0;
    const tokenFresh = r.access_token && (r.access_token_expires_at ?? 0) - 5 * 60_000 > t;
    if (action === "dispatch" && !tokenFresh && !tokenNeeded.has(r.installation_id)) extra++;
    if (cost + extra > ctx.remaining) break;
    if (action === "dispatch" && !tokenFresh) tokenNeeded.add(r.installation_id);
    cost += extra;
    selected.push({ ...r, action, reason });
  }
  if (selected.length === 0) return out;

  // Claim atomically: only the invocation that moves next_run_at gets to dispatch.
  const nextTimes = selected.map((r) => {
    try {
      return nextRunAfter(r.cron, r.timezone, Math.max(scheduledTime, r.next_run_at));
    } catch {
      return null;
    }
  });
  const claims = await ctx.batch(
    selected.map((r, i) =>
      ctx.stmt("UPDATE schedules SET next_run_at = ?3, last_run_at = ?4 WHERE id = ?1 AND next_run_at = ?2", r.id, r.next_run_at, nextTimes[i], r.next_run_at),
    ),
  );
  const won = selected.filter((_, i) => (claims[i]?.meta?.changes ?? 0) === 1);

  const results = await Promise.all(
    won.map(async (r): Promise<{ row: typeof r; res: DispatchResult }> => {
      if (r.action === "skip") return { row: r, res: { status: -1, ok: false, error: r.reason!, runId: null, runUrl: null } };
      if (!r.default_branch && !r.ref) return { row: r, res: { status: 0, ok: false, error: "デフォルトブランチが不明です (再同期してください)", runId: null, runUrl: null } };
      try {
        const token = await installationToken(ctx, app, r.installation_id, r);
        const res = await dispatchWorkflow(ctx, token, r.full_name, r.workflow_path, r.ref || r.default_branch!, r.inputs ? JSON.parse(r.inputs) : null);
        if (res.status === 401) forgetInstallationToken(r.installation_id);
        return { row: r, res };
      } catch (e) {
        return { row: r, res: { status: 0, ok: false, error: (e as Error).message, runId: null, runUrl: null } };
      }
    }),
  );

  const done = Date.now();
  const statements: D1PreparedStatement[] = [];
  for (const { row, res } of results) {
    if (res.status === -1) out.skipped++;
    else if (res.ok) out.dispatched++;
    else out.failed++;
    statements.push(
      ctx.stmt(
        "INSERT INTO runs (schedule_id, repository_id, trigger, scheduled_at, dispatched_at, status, error, run_id, run_url) VALUES (?1, ?2, 'cron', ?3, ?4, ?5, ?6, ?7, ?8)",
        row.id,
        row.repository_id,
        row.next_run_at,
        done,
        res.status,
        res.error,
        res.runId,
        res.runUrl,
      ),
      ctx.stmt(
        "UPDATE schedules SET last_dispatched_at = ?2, last_status = ?3, last_error = ?4, last_run_url = ?5 WHERE id = ?1",
        row.id,
        done,
        res.status,
        res.error,
        res.runUrl,
      ),
    );
    if (res.ok) console.log(`dispatched ${row.full_name} ${row.workflow_path} (${row.cron} ${row.timezone}) delay=${done - row.next_run_at}ms`);
    else console.warn(`dispatch ${row.full_name} ${row.workflow_path}: ${res.status} ${res.error}`);
  }
  statements.push(...takeTokenWrites(ctx));
  await ctx.batch(statements);
  return out;
}

/** Periodic housekeeping, spread over different minutes so a single tick stays cheap. */
export async function maintenance(ctx: Ctx, app: AppConfig, scheduledTime: number): Promise<void> {
  const d = new Date(scheduledTime);
  const minute = d.getUTCMinutes();
  const t = Date.now();

  if (minute % 10 === 3) {
    // Re-scan repositories not synced for a day (missed webhooks, external changes).
    await ctx.run(
      `UPDATE repositories SET needs_sync = 1, next_sync_at = 0, sync_gen = sync_gen + 1
       WHERE id IN (SELECT id FROM repositories WHERE needs_sync = 0 AND (synced_at IS NULL OR synced_at < ?1) LIMIT 20)`,
      t - 24 * 60 * 60_000,
    );
  }
  if (minute % 10 === 7 && ctx.remaining > 8) {
    // Re-list the repositories of one installation every 6 hours.
    const inst = await ctx.first<{ id: number; access_token: string | null; access_token_expires_at: number | null }>(
      `SELECT id, access_token, access_token_expires_at FROM installations
       WHERE suspended = 0 AND (reconciled_at IS NULL OR reconciled_at < ?1) ORDER BY reconciled_at LIMIT 1`,
      t - 6 * 60 * 60_000,
    );
    if (inst) await reconcileInstallation(ctx, app, inst.id, inst);
  }
  if (minute === 17 && ctx.remaining > 6) {
    // Hourly: discover installations whose webhooks we missed (or that were removed).
    await reconcileInstallations(ctx, app, await appJwt(app));
  }
  if (minute === 33) {
    // Hourly: keep only the latest runs per schedule.
    await ctx.run(
      `DELETE FROM runs WHERE id IN (
         SELECT id FROM (SELECT id, ROW_NUMBER() OVER (PARTITION BY schedule_id ORDER BY id DESC) AS rn FROM runs) WHERE rn > ?1)`,
      RUNS_KEPT_PER_SCHEDULE,
    );
  }
}
