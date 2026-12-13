import { loadApp, type AppConfig } from "./config";
import { Ctx, HttpError, json, type Env } from "./env";
import { dispatchWorkflow, GitHubError, ghFetch, ghJson, workflowFileName } from "./github";
import { processSyncQueue, requestSyncStmt, upsertInstallationStmt, upsertRepoStmt, type InstallationRef } from "./sync";

export const VERSION = "1.0.0";

interface UserInstallation extends InstallationRef {
  id: number;
  html_url?: string;
  app_slug?: string;
  target_type?: string;
  account: { login: string; id: number; type: string; avatar_url: string; html_url: string };
}

interface UserRepo {
  id: number;
  node_id: string;
  full_name: string;
  html_url: string;
  private: boolean;
  archived: boolean;
  default_branch: string;
  permissions?: { admin?: boolean; maintain?: boolean; push?: boolean; pull?: boolean };
}

function bearer(request: Request): string {
  const auth = request.headers.get("authorization") || "";
  if (!auth.startsWith("Bearer ") || auth.length < 12) throw new HttpError(401, "ログインしてください");
  return auth.slice(7).trim();
}

/** User-token GitHub calls: map GitHub's 401 to ours so the UI can ask for a new login. */
async function asUser<T>(p: Promise<T>): Promise<T> {
  try {
    return await p;
  } catch (e) {
    if (e instanceof GitHubError && e.status === 401) throw new HttpError(401, "ログインの有効期限が切れました。もう一度ログインしてください");
    throw e;
  }
}

async function requireApp(ctx: Ctx): Promise<AppConfig> {
  const app = await loadApp(ctx);
  if (!app) throw new HttpError(503, "GitHub App がまだ設定されていません (/setup)");
  return app;
}

export async function handleApi(request: Request, env: Env, ectx: ExecutionContext, url: URL): Promise<Response> {
  const ctx = new Ctx(env);
  const path = url.pathname;
  const method = request.method;

  if (path === "/api/config" && method === "GET") return apiConfig(ctx, url);
  if (path === "/api/installations" && method === "GET") return apiInstallations(ctx, request);
  let m = /^\/api\/repositories\/(\d+)\/sync$/.exec(path);
  if (m && method === "POST") return apiSync(ctx, request, Number(m[1]));
  m = /^\/api\/schedules\/(\d+)\/dispatch$/.exec(path);
  if (m && method === "POST") return apiDispatch(ctx, request, Number(m[1]));
  throw new HttpError(404, "not found");
}

async function apiConfig(ctx: Ctx, url: URL): Promise<Response> {
  const app = await loadApp(ctx);
  return json({
    version: VERSION,
    configured: !!app,
    worker_url: url.origin,
    pages_url: ctx.env.PAGES_URL,
    app: app
      ? {
          name: app.name,
          slug: app.slug,
          html_url: app.htmlUrl || `${ctx.webBase}/apps/${app.slug}`,
          install_url: `${app.htmlUrl || `${ctx.webBase}/apps/${app.slug}`}/installations/new`,
          owner: app.ownerLogin ?? null,
          public: app.public ?? null,
          login_enabled: !!(app.clientId && app.clientSecret),
        }
      : null,
  });
}

interface RepoRow {
  id: number;
  full_name: string;
  default_branch: string | null;
  archived: number;
  needs_sync: number;
  synced_at: number | null;
  synced_sha: string | null;
  sync_error: string | null;
}

interface ScheduleRow {
  id: number;
  repository_id: number;
  workflow_path: string;
  workflow_name: string | null;
  line: number;
  raw: string;
  cron: string;
  timezone: string;
  ref: string | null;
  inputs: string | null;
  error: string | null;
  next_run_at: number | null;
  last_run_at: number | null;
  last_dispatched_at: number | null;
  last_status: number | null;
  last_error: string | null;
  last_run_url: string | null;
}

interface RunRow {
  schedule_id: number;
  trigger: string;
  scheduled_at: number;
  dispatched_at: number;
  status: number | null;
  error: string | null;
  run_url: string | null;
}

async function apiInstallations(ctx: Ctx, request: Request): Promise<Response> {
  const token = bearer(request);
  await requireApp(ctx);
  const res = await asUser(ghJson<{ total_count: number; installations: UserInstallation[] }>(ctx, "/user/installations?per_page=100", { token }));

  const installations: { inst: UserInstallation; repos: UserRepo[]; partial: boolean }[] = [];
  for (const inst of res.installations) {
    const repos: UserRepo[] = [];
    let partial = true;
    for (let page = 1; page <= 10 && ctx.remaining > 3; page++) {
      const r = await asUser(
        ghJson<{ total_count: number; repositories: UserRepo[] }>(ctx, `/user/installations/${inst.id}/repositories?per_page=100&page=${page}`, {
          token,
        }),
      );
      repos.push(...r.repositories);
      if (r.repositories.length < 100 || repos.length >= r.total_count) {
        partial = false;
        break;
      }
    }
    installations.push({ inst, repos, partial });
  }

  const allRepoIds = JSON.stringify(installations.flatMap((i) => i.repos.map((r) => r.id)));
  const instIds = JSON.stringify(installations.map((i) => i.inst.id));
  const [repoRes, schedRes, runRes, instRes] = await ctx.batch([
    ctx.stmt(
      "SELECT id, full_name, default_branch, archived, needs_sync, synced_at, synced_sha, sync_error FROM repositories WHERE id IN (SELECT value FROM json_each(?1))",
      allRepoIds,
    ),
    ctx.stmt(
      `SELECT id, repository_id, workflow_path, workflow_name, line, raw, cron, timezone, ref, inputs, error, next_run_at,
              last_run_at, last_dispatched_at, last_status, last_error, last_run_url
       FROM schedules WHERE repository_id IN (SELECT value FROM json_each(?1)) ORDER BY workflow_path, line`,
      allRepoIds,
    ),
    ctx.stmt(
      `SELECT schedule_id, trigger, scheduled_at, dispatched_at, status, error, run_url FROM (
         SELECT *, ROW_NUMBER() OVER (PARTITION BY schedule_id ORDER BY id DESC) AS rn
         FROM runs WHERE repository_id IN (SELECT value FROM json_each(?1))) WHERE rn <= 10 ORDER BY id DESC`,
      allRepoIds,
    ),
    ctx.stmt("SELECT id FROM installations WHERE id IN (SELECT value FROM json_each(?1))", instIds),
  ]);
  const repoRows = new Map(((repoRes.results ?? []) as unknown as RepoRow[]).map((r) => [r.id, r]));
  const schedByRepo = new Map<number, ScheduleRow[]>();
  for (const s of (schedRes.results ?? []) as unknown as ScheduleRow[]) {
    const list = schedByRepo.get(s.repository_id) ?? [];
    list.push(s);
    schedByRepo.set(s.repository_id, list);
  }
  const runsBySchedule = new Map<number, RunRow[]>();
  for (const r of (runRes.results ?? []) as unknown as RunRow[]) {
    const list = runsBySchedule.get(r.schedule_id) ?? [];
    list.push(r);
    runsBySchedule.set(r.schedule_id, list);
  }
  const knownInst = new Set(((instRes.results ?? []) as { id: number }[]).map((r) => r.id));

  // Self-heal: anything GitHub says is installed but we never heard about gets queued for a scan.
  const t = Date.now();
  const heal: D1PreparedStatement[] = [];
  for (const { inst, repos } of installations) {
    if (!knownInst.has(inst.id)) heal.push(upsertInstallationStmt(ctx, inst, t));
    for (const r of repos) if (!repoRows.has(r.id)) heal.push(upsertRepoStmt(ctx, inst.id, r, t, false));
  }
  if (heal.length && ctx.remaining > 1) await ctx.batch(heal);

  const web = ctx.webBase;
  return json({
    now: t,
    installations: installations.map(({ inst, repos, partial }) => ({
      id: inst.id,
      account: {
        login: inst.account?.login,
        type: inst.account?.type,
        avatar_url: inst.account?.avatar_url,
        html_url: inst.account?.html_url,
      },
      repository_selection: inst.repository_selection,
      suspended: !!inst.suspended_at,
      settings_url: inst.html_url,
      partial,
      repositories: repos
        .map((r) => {
          const row = repoRows.get(r.id);
          const branch = row?.default_branch || r.default_branch;
          return {
            id: r.id,
            full_name: r.full_name,
            html_url: r.html_url,
            private: r.private,
            archived: r.archived,
            default_branch: branch,
            can_dispatch: !!(r.permissions?.push || r.permissions?.maintain || r.permissions?.admin),
            sync: {
              tracked: !!row,
              pending: !row || row.needs_sync === 1,
              synced_at: row?.synced_at ?? null,
              synced_sha: row?.synced_sha ?? null,
              error: row?.sync_error ?? null,
            },
            schedules: (schedByRepo.get(r.id) ?? []).map((s) => ({
              id: s.id,
              workflow_path: s.workflow_path,
              workflow_name: s.workflow_name,
              line: s.line,
              raw: s.raw,
              cron: s.cron,
              timezone: s.timezone,
              ref: s.ref,
              inputs: s.inputs ? JSON.parse(s.inputs) : null,
              error: s.error,
              next_run_at: s.next_run_at,
              last_run_at: s.last_run_at,
              last_dispatched_at: s.last_dispatched_at,
              last_status: s.last_status,
              last_error: s.last_error,
              last_run_url: s.last_run_url,
              file_url: `${web}/${r.full_name}/blob/${encodeURIComponent(branch || "HEAD")}/${s.workflow_path}#L${s.line}`,
              actions_url: `${web}/${r.full_name}/actions/workflows/${encodeURIComponent(workflowFileName(s.workflow_path))}`,
              runs: runsBySchedule.get(s.id) ?? [],
            })),
          };
        })
        .sort((a, b) => b.schedules.length - a.schedules.length || a.full_name.localeCompare(b.full_name)),
    })),
  });
}

/** The user must be able to see the repository through the app (their user token says so). */
async function assertUserCanSee(ctx: Ctx, token: string, fullName: string, repoId: number): Promise<{ push: boolean }> {
  const res = await ghFetch(ctx, `/repos/${fullName}`, { token });
  if (res.status === 401) throw new HttpError(401, "ログインの有効期限が切れました。もう一度ログインしてください");
  if (!res.ok) throw new HttpError(403, "このリポジトリにアクセスできません");
  const repo = (await res.json()) as { id: number; permissions?: { push?: boolean; maintain?: boolean; admin?: boolean } };
  if (repo.id !== repoId) throw new HttpError(403, "このリポジトリにアクセスできません");
  return { push: !!(repo.permissions?.push || repo.permissions?.maintain || repo.permissions?.admin) };
}

async function apiSync(ctx: Ctx, request: Request, repoId: number): Promise<Response> {
  const token = bearer(request);
  const app = await requireApp(ctx);
  const repo = await ctx.first<{ id: number; full_name: string }>("SELECT id, full_name FROM repositories WHERE id = ?1", repoId);
  if (!repo) throw new HttpError(404, "リポジトリが見つかりません (アプリがインストールされているか確認してください)");
  await assertUserCanSee(ctx, token, repo.full_name, repo.id);
  await ctx.batch([requestSyncStmt(ctx, repo.id)]);
  const summary = await processSyncQueue(ctx, app, { repoIds: [repo.id], maxRepos: 1 });
  const row = await ctx.first<{ sync_error: string | null; synced_at: number | null }>(
    "SELECT sync_error, synced_at FROM repositories WHERE id = ?1",
    repo.id,
  );
  return json({ ok: summary.synced === 1 && !row?.sync_error, error: row?.sync_error ?? null, synced_at: row?.synced_at ?? null });
}

async function apiDispatch(ctx: Ctx, request: Request, scheduleId: number): Promise<Response> {
  const token = bearer(request);
  await requireApp(ctx);
  const s = await ctx.first<{
    id: number;
    repository_id: number;
    workflow_path: string;
    ref: string | null;
    inputs: string | null;
    error: string | null;
    full_name: string;
    default_branch: string | null;
  }>(
    `SELECT s.id, s.repository_id, s.workflow_path, s.ref, s.inputs, s.error, r.full_name, r.default_branch
     FROM schedules s JOIN repositories r ON r.id = s.repository_id WHERE s.id = ?1`,
    scheduleId,
  );
  if (!s) throw new HttpError(404, "スケジュールが見つかりません");
  if (s.error) throw new HttpError(400, `このスケジュールにはエラーがあります: ${s.error}`);
  const ref = s.ref || s.default_branch;
  if (!ref) throw new HttpError(409, "デフォルトブランチが不明です。再同期してください");
  // Dispatch with the *user's* token so GitHub enforces the user's own write permission.
  const started = Date.now();
  const res = await dispatchWorkflow(ctx, token, s.full_name, s.workflow_path, ref, s.inputs ? JSON.parse(s.inputs) : null);
  if (res.status === 401) throw new HttpError(401, "ログインの有効期限が切れました。もう一度ログインしてください");
  await ctx.batch([
    ctx.stmt(
      "INSERT INTO runs (schedule_id, repository_id, trigger, scheduled_at, dispatched_at, status, error, run_id, run_url) VALUES (?1, ?2, 'manual', ?3, ?4, ?5, ?6, ?7, ?8)",
      s.id,
      s.repository_id,
      started,
      Date.now(),
      res.status,
      res.error,
      res.runId,
      res.runUrl,
    ),
  ]);
  return json({ ok: res.ok, status: res.status, error: res.error, run_url: res.runUrl }, res.ok ? 200 : 502);
}
