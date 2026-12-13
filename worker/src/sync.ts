import type { AppConfig } from "./config";
import { nextRunAfter } from "./cron";
import { BudgetExceeded, type Ctx } from "./env";
import {
  errorMessage,
  forgetInstallationToken,
  ghFetch,
  ghJson,
  GitHubError,
  graphql,
  installationToken,
  takeTokenWrites,
} from "./github";
import { isWorkflowPath, parseWorkflow, type CronSpec } from "./parse";

/** Minimal repository shape found in webhook payloads and REST responses. */
export interface RepoRef {
  id: number;
  node_id?: string | null;
  full_name: string;
  private?: boolean;
  archived?: boolean;
  default_branch?: string | null;
}

export interface InstallationRef {
  id: number;
  account?: { login?: string; id?: number; type?: string; avatar_url?: string } | null;
  repository_selection?: string;
  suspended_at?: string | null;
}

const CHUNK = 10; // repositories per GraphQL query / D1 batch
const LEASE_MS = 2 * 60_000;

// ---------------------------------------------------------------------------
// Statements used by webhooks, reconciliation and the API
// ---------------------------------------------------------------------------

export function upsertInstallationStmt(ctx: Ctx, inst: InstallationRef, t: number): D1PreparedStatement {
  return ctx.stmt(
    `INSERT INTO installations (id, account_login, account_id, account_type, account_avatar_url, repository_selection, suspended, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)
     ON CONFLICT(id) DO UPDATE SET account_login = excluded.account_login, account_id = excluded.account_id,
       account_type = excluded.account_type, account_avatar_url = excluded.account_avatar_url,
       repository_selection = COALESCE(excluded.repository_selection, installations.repository_selection),
       suspended = excluded.suspended, updated_at = excluded.updated_at`,
    inst.id,
    inst.account?.login ?? "unknown",
    inst.account?.id ?? null,
    inst.account?.type ?? null,
    inst.account?.avatar_url ?? null,
    inst.repository_selection ?? null,
    inst.suspended_at ? 1 : 0,
    t,
  );
}

/** Inserts or refreshes a repository row. New rows always need a sync; `forceSync` also requeues existing ones. */
export function upsertRepoStmt(ctx: Ctx, installationId: number, r: RepoRef, t: number, forceSync: boolean): D1PreparedStatement {
  const requeue = forceSync ? ", needs_sync = 1, next_sync_at = 0, sync_attempts = 0, sync_gen = repositories.sync_gen + 1" : "";
  return ctx.stmt(
    `INSERT INTO repositories (id, node_id, installation_id, full_name, private, archived, default_branch, needs_sync, next_sync_at, sync_gen, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1, 0, 1, ?8, ?8)
     ON CONFLICT(id) DO UPDATE SET node_id = COALESCE(excluded.node_id, repositories.node_id),
       installation_id = excluded.installation_id, full_name = excluded.full_name, private = excluded.private,
       archived = COALESCE(?9, repositories.archived), default_branch = COALESCE(excluded.default_branch, repositories.default_branch),
       updated_at = excluded.updated_at${requeue}`,
    r.id,
    r.node_id ?? null,
    installationId,
    r.full_name,
    r.private ? 1 : 0,
    r.archived ? 1 : 0,
    r.default_branch ?? null,
    t,
    r.archived === undefined ? null : r.archived ? 1 : 0,
  );
}

export function requestSyncStmt(ctx: Ctx, repoId: number, expectedSha: string | null = null): D1PreparedStatement {
  return ctx.stmt(
    `UPDATE repositories SET needs_sync = 1, next_sync_at = 0, sync_attempts = 0, sync_gen = sync_gen + 1,
       expected_sha = ?2, updated_at = ?3 WHERE id = ?1`,
    repoId,
    expectedSha,
    Date.now(),
  );
}

export function deleteReposStmts(ctx: Ctx, repoIds: number[]): D1PreparedStatement[] {
  if (repoIds.length === 0) return [];
  const ids = JSON.stringify(repoIds);
  return [
    ctx.stmt("DELETE FROM runs WHERE repository_id IN (SELECT value FROM json_each(?1))", ids),
    ctx.stmt("DELETE FROM schedules WHERE repository_id IN (SELECT value FROM json_each(?1))", ids),
    ctx.stmt("DELETE FROM repositories WHERE id IN (SELECT value FROM json_each(?1))", ids),
  ];
}

export function deleteInstallationStmts(ctx: Ctx, installationId: number): D1PreparedStatement[] {
  const sub = "SELECT id FROM repositories WHERE installation_id = ?1";
  return [
    ctx.stmt(`DELETE FROM runs WHERE repository_id IN (${sub})`, installationId),
    ctx.stmt(`DELETE FROM schedules WHERE repository_id IN (${sub})`, installationId),
    ctx.stmt("DELETE FROM repositories WHERE installation_id = ?1", installationId),
    ctx.stmt("DELETE FROM installations WHERE id = ?1", installationId),
  ];
}

// ---------------------------------------------------------------------------
// Fetching workflow files (GraphQL: one request for up to CHUNK repositories)
// ---------------------------------------------------------------------------

const REPO_FIELDS = `databaseId nameWithOwner isArchived isPrivate
  defaultBranchRef { name target { oid } }
  object(expression: "HEAD:.github/workflows") {
    ... on Tree { entries { name type object { ... on Blob { text isTruncated isBinary } } } }
  }`;

interface RemoteRepo {
  databaseId: number;
  nameWithOwner: string;
  isArchived: boolean;
  isPrivate: boolean;
  defaultBranchRef: { name: string; target: { oid: string } | null } | null;
  object: {
    entries?: { name: string; type: string; object: { text?: string | null; isTruncated?: boolean; isBinary?: boolean } | null }[];
  } | null;
}

interface ClaimedRepo {
  id: number;
  node_id: string | null;
  full_name: string;
  installation_id: number;
  expected_sha: string | null;
  sync_attempts: number;
  sync_gen: number;
}

interface WorkflowFile {
  path: string;
  text: string;
}

type FetchOutcome =
  | { ok: true; remote: RemoteRepo; files: WorkflowFile[] }
  | { ok: false; notFound: boolean; error: string };

function graphqlQuery(repos: ClaimedRepo[]): string {
  const parts = repos.map((r, i) => {
    if (r.node_id) return `r${i}: node(id: ${JSON.stringify(r.node_id)}) { ... on Repository { ${REPO_FIELDS} } }`;
    const [owner, name] = r.full_name.split("/");
    return `r${i}: repository(owner: ${JSON.stringify(owner)}, name: ${JSON.stringify(name)}) { ${REPO_FIELDS} }`;
  });
  return `query {\n${parts.join("\n")}\n}`;
}

async function fetchRawFile(ctx: Ctx, token: string, fullName: string, path: string, ref: string): Promise<string> {
  const res = await ghFetch(ctx, `/repos/${fullName}/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(ref)}`, {
    token,
    accept: "application/vnd.github.raw+json",
  });
  if (!res.ok) throw new GitHubError(res.status, (await errorMessage(res)).message);
  return res.text();
}

async function fetchChunk(ctx: Ctx, token: string, repos: ClaimedRepo[]): Promise<FetchOutcome[]> {
  const result = await graphql<Record<string, RemoteRepo | null>>(ctx, token, graphqlQuery(repos));
  const outcomes: FetchOutcome[] = [];
  for (let i = 0; i < repos.length; i++) {
    const alias = `r${i}`;
    const remote = result.data?.[alias] ?? null;
    if (!remote || typeof remote.databaseId !== "number") {
      const errs = (result.errors ?? []).filter((e) => e.path?.[0] === alias);
      const notFound = errs.some((e) => e.type === "NOT_FOUND") || (!errs.length && result.data != null && alias in result.data);
      const msg = errs.map((e) => e.message).join("; ") || (result.errors ?? []).map((e) => e.message).join("; ") || "repository not found";
      outcomes.push({ ok: false, notFound, error: msg });
      continue;
    }
    const files: WorkflowFile[] = [];
    let error: string | null = null;
    const oid = remote.defaultBranchRef?.target?.oid;
    for (const entry of remote.object?.entries ?? []) {
      const path = `.github/workflows/${entry.name}`;
      if (entry.type !== "blob" || !isWorkflowPath(path)) continue;
      const blob = entry.object;
      if (!blob || blob.isBinary) continue;
      if (blob.isTruncated || typeof blob.text !== "string") {
        try {
          files.push({ path, text: await fetchRawFile(ctx, token, remote.nameWithOwner, path, oid || "HEAD") });
        } catch (e) {
          if (e instanceof BudgetExceeded) throw e;
          error = `${path}: ${(e as Error).message}`;
        }
        continue;
      }
      files.push({ path, text: blob.text });
    }
    if (error) outcomes.push({ ok: false, notFound: false, error });
    else outcomes.push({ ok: true, remote, files });
  }
  return outcomes;
}

// ---------------------------------------------------------------------------
// Diffing parsed schedules against D1
// ---------------------------------------------------------------------------

interface ExistingSchedule {
  id: number;
  repository_id: number;
  spec_key: string;
  workflow_name: string | null;
  line: number;
  cron: string;
  timezone: string;
  ref: string | null;
  inputs: string | null;
  error: string | null;
  next_run_at: number | null;
}

interface DesiredSchedule {
  key: string;
  path: string;
  workflowName: string | null;
  spec: CronSpec;
}

export function desiredSchedules(files: WorkflowFile[], nowMs: number): DesiredSchedule[] {
  const out: DesiredSchedule[] = [];
  for (const f of [...files].sort((a, b) => a.path.localeCompare(b.path))) {
    const parsed = parseWorkflow(f.text, nowMs);
    const seen = new Map<string, number>();
    for (const spec of parsed.specs) {
      const n = (seen.get(spec.raw) ?? 0) + 1;
      seen.set(spec.raw, n);
      out.push({ key: `${f.path}\u0000${spec.raw}\u0000${n}`, path: f.path, workflowName: parsed.name, spec });
    }
  }
  return out;
}

function inputsJson(spec: CronSpec): string | null {
  if (!spec.inputs) return null;
  const sorted: Record<string, string> = {};
  for (const k of Object.keys(spec.inputs).sort()) sorted[k] = spec.inputs[k];
  return JSON.stringify(sorted);
}

export function diffStatements(
  ctx: Ctx,
  repoId: number,
  desired: DesiredSchedule[],
  existing: ExistingSchedule[],
  nowMs: number,
): { statements: D1PreparedStatement[]; added: number; removed: number; changed: number } {
  const statements: D1PreparedStatement[] = [];
  const byKey = new Map(existing.map((e) => [e.spec_key, e]));
  let added = 0;
  let changed = 0;
  for (const d of desired) {
    const s = d.spec;
    const inputs = inputsJson(s);
    const prev = byKey.get(d.key);
    byKey.delete(d.key);
    if (!prev) {
      const next = s.error ? null : nextRunAfter(s.cron, s.timezone, nowMs);
      statements.push(
        ctx.stmt(
          `INSERT INTO schedules (repository_id, workflow_path, workflow_name, spec_key, line, raw, cron, timezone, ref, inputs, error, next_run_at, created_at, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?13)
           ON CONFLICT(repository_id, spec_key) DO UPDATE SET workflow_name = excluded.workflow_name, line = excluded.line,
             error = excluded.error, updated_at = excluded.updated_at`,
          repoId,
          d.path,
          d.workflowName,
          d.key,
          s.line,
          s.raw,
          s.cron,
          s.timezone,
          s.ref,
          inputs,
          s.error,
          next,
          nowMs,
        ),
      );
      added++;
      continue;
    }
    const scheduleChanged = prev.cron !== s.cron || prev.timezone !== s.timezone || (prev.error === null) !== (s.error === null);
    const same =
      !scheduleChanged &&
      prev.workflow_name === d.workflowName &&
      prev.line === s.line &&
      prev.ref === s.ref &&
      prev.inputs === inputs &&
      prev.error === s.error &&
      !(s.error === null && prev.next_run_at === null);
    if (same) continue;
    let next = prev.next_run_at;
    if (s.error) next = null;
    else if (scheduleChanged || next === null) next = nextRunAfter(s.cron, s.timezone, nowMs);
    statements.push(
      ctx.stmt(
        `UPDATE schedules SET workflow_name = ?2, line = ?3, cron = ?4, timezone = ?5, ref = ?6, inputs = ?7, error = ?8,
           next_run_at = ?9, updated_at = ?10 WHERE id = ?1`,
        prev.id,
        d.workflowName,
        s.line,
        s.cron,
        s.timezone,
        s.ref,
        inputs,
        s.error,
        next,
        nowMs,
      ),
    );
    changed++;
  }
  const removedIds = [...byKey.values()].map((e) => e.id);
  if (removedIds.length) {
    const ids = JSON.stringify(removedIds);
    statements.push(ctx.stmt("DELETE FROM runs WHERE schedule_id IN (SELECT value FROM json_each(?1))", ids));
    statements.push(ctx.stmt("DELETE FROM schedules WHERE id IN (SELECT value FROM json_each(?1))", ids));
  }
  return { statements, added, removed: removedIds.length, changed };
}

// ---------------------------------------------------------------------------
// The sync queue
// ---------------------------------------------------------------------------

function backoffMs(attempts: number): number {
  return Math.min(60 * 60_000, 60_000 * 2 ** Math.max(0, attempts - 1));
}

/** Marks a repository as finished (or retried), unless someone requested a newer sync meanwhile. */
function finishStmt(
  ctx: Ctx,
  repo: ClaimedRepo,
  t: number,
  fields: {
    fullName?: string;
    defaultBranch?: string | null;
    private?: boolean;
    archived?: boolean;
    sha?: string | null;
    error: string | null;
    retry: boolean;
    attempts: number;
    keepExpected: boolean;
  },
): D1PreparedStatement {
  const needs = fields.retry ? 1 : 0;
  const nextAt = fields.retry ? t + backoffMs(fields.attempts) : 0;
  return ctx.stmt(
    `UPDATE repositories SET
       full_name = COALESCE(?3, full_name),
       default_branch = CASE WHEN ?4 = 1 THEN ?5 ELSE default_branch END,
       private = COALESCE(?6, private),
       archived = COALESCE(?7, archived),
       synced_sha = CASE WHEN ?12 IS NULL THEN COALESCE(?8, synced_sha) ELSE synced_sha END,
       synced_at = CASE WHEN ?12 IS NULL THEN ?2 ELSE synced_at END,
       sync_error = ?12,
       needs_sync = CASE WHEN sync_gen = ?9 THEN ?10 ELSE 1 END,
       next_sync_at = CASE WHEN sync_gen = ?9 THEN ?11 ELSE 0 END,
       sync_attempts = CASE WHEN sync_gen = ?9 THEN ?13 ELSE 0 END,
       expected_sha = CASE WHEN sync_gen = ?9 AND ?14 = 0 THEN NULL ELSE expected_sha END,
       updated_at = ?2
     WHERE id = ?1`,
    repo.id,
    t,
    fields.fullName ?? null,
    fields.defaultBranch !== undefined ? 1 : 0,
    fields.defaultBranch ?? null,
    fields.private === undefined ? null : fields.private ? 1 : 0,
    fields.archived === undefined ? null : fields.archived ? 1 : 0,
    fields.sha ?? null,
    repo.sync_gen,
    needs,
    nextAt,
    fields.error,
    fields.retry ? fields.attempts : 0,
    fields.keepExpected ? 1 : 0,
  );
}

export interface SyncSummary {
  synced: number;
  failed: number;
  pending: boolean;
}

/**
 * Leases repositories that need a workflow rescan, fetches their workflow files and rewrites
 * their schedules. Safe to run concurrently (lease + sync_gen guard + unique spec_key).
 */
export async function processSyncQueue(
  ctx: Ctx,
  app: AppConfig,
  opts: { repoIds?: number[]; maxRepos?: number } = {},
): Promise<SyncSummary> {
  const summary: SyncSummary = { synced: 0, failed: 0, pending: false };
  // claim + read batch + (token + graphql + write) per chunk
  if (ctx.remaining < 5) return { ...summary, pending: true };
  const t = Date.now();
  const maxByBudget = Math.max(1, Math.floor((ctx.remaining - 2) / 3)) * CHUNK;
  const limit = Math.min(opts.maxRepos ?? 20, maxByBudget);
  const filter = opts.repoIds ? "AND id IN (SELECT value FROM json_each(?4))" : "";
  const claimed = await ctx.all<ClaimedRepo>(
    `UPDATE repositories SET next_sync_at = ?2
     WHERE id IN (
       SELECT id FROM repositories
       WHERE needs_sync = 1 AND next_sync_at <= ?1 ${filter}
         AND installation_id NOT IN (SELECT id FROM installations WHERE suspended = 1)
       ORDER BY next_sync_at LIMIT ?3)
     RETURNING id, node_id, full_name, installation_id, expected_sha, sync_attempts, sync_gen`,
    t,
    t + LEASE_MS,
    limit,
    ...(opts.repoIds ? [JSON.stringify(opts.repoIds)] : []),
  );
  if (claimed.length === 0) return summary;
  summary.pending = claimed.length >= limit;

  const repoIds = JSON.stringify(claimed.map((r) => r.id));
  const instIds = JSON.stringify([...new Set(claimed.map((r) => r.installation_id))]);
  const [instRes, schedRes] = await ctx.batch([
    ctx.stmt("SELECT id, access_token, access_token_expires_at FROM installations WHERE id IN (SELECT value FROM json_each(?1))", instIds),
    ctx.stmt(
      `SELECT id, repository_id, spec_key, workflow_name, line, cron, timezone, ref, inputs, error, next_run_at
       FROM schedules WHERE repository_id IN (SELECT value FROM json_each(?1))`,
      repoIds,
    ),
  ]);
  const installations = new Map(
    ((instRes.results ?? []) as { id: number; access_token: string | null; access_token_expires_at: number | null }[]).map((i) => [i.id, i]),
  );
  const existingByRepo = new Map<number, ExistingSchedule[]>();
  for (const s of (schedRes.results ?? []) as unknown as ExistingSchedule[]) {
    const list = existingByRepo.get(s.repository_id) ?? [];
    list.push(s);
    existingByRepo.set(s.repository_id, list);
  }

  // group by installation, then chunk
  const groups = new Map<number, ClaimedRepo[]>();
  for (const r of claimed) {
    const list = groups.get(r.installation_id) ?? [];
    list.push(r);
    groups.set(r.installation_id, list);
  }

  try {
    for (const [installationId, repos] of groups) {
      for (let i = 0; i < repos.length; i += CHUNK) {
        const chunk = repos.slice(i, i + CHUNK);
        if (ctx.remaining < 3) {
          summary.pending = true;
          return summary; // leases expire and the next tick continues
        }
        const statements: D1PreparedStatement[] = [];
        const now2 = Date.now();
        let outcomes: FetchOutcome[];
        try {
          const token = await installationToken(ctx, app, installationId, installations.get(installationId));
          outcomes = await fetchChunk(ctx, token, chunk);
        } catch (e) {
          if (e instanceof BudgetExceeded) throw e;
          if (e instanceof GitHubError && e.status === 401) forgetInstallationToken(installationId);
          const msg = `GitHub API: ${(e as Error).message}`;
          outcomes = chunk.map(() => ({ ok: false, notFound: false, error: msg }) as FetchOutcome);
        }
        chunk.forEach((repo, idx) => {
          const o = outcomes[idx];
          if (o.ok) {
            const desired = desiredSchedules(o.files, now2);
            const diff = diffStatements(ctx, repo.id, desired, existingByRepo.get(repo.id) ?? [], now2);
            statements.push(...diff.statements);
            const sha = o.remote.defaultBranchRef?.target?.oid ?? null;
            const waitingForPush = !!repo.expected_sha && sha !== repo.expected_sha && repo.sync_attempts < 3;
            statements.push(
              finishStmt(ctx, repo, now2, {
                fullName: o.remote.nameWithOwner,
                defaultBranch: o.remote.defaultBranchRef?.name ?? null,
                private: o.remote.isPrivate,
                archived: o.remote.isArchived,
                sha,
                error: null,
                retry: waitingForPush,
                attempts: repo.sync_attempts + 1,
                keepExpected: waitingForPush,
              }),
            );
            summary.synced++;
          } else if (o.notFound && repo.sync_attempts >= 2) {
            // The app still cannot see this repository after retries: stop dispatching to it.
            statements.push(ctx.stmt("DELETE FROM runs WHERE repository_id = ?1", repo.id));
            statements.push(ctx.stmt("DELETE FROM schedules WHERE repository_id = ?1", repo.id));
            statements.push(
              finishStmt(ctx, repo, now2, { error: `リポジトリにアクセスできません: ${o.error}`, retry: false, attempts: 0, keepExpected: false }),
            );
            summary.failed++;
          } else {
            const attempts = repo.sync_attempts + 1;
            statements.push(finishStmt(ctx, repo, now2, { error: o.error, retry: true, attempts, keepExpected: true }));
            summary.failed++;
          }
        });
        statements.push(...takeTokenWrites(ctx));
        await ctx.batch(statements);
      }
    }
  } catch (e) {
    if (e instanceof BudgetExceeded) {
      summary.pending = true;
      return summary;
    }
    throw e;
  }
  return summary;
}

// ---------------------------------------------------------------------------
// Reconciliation (recovers from missed webhooks)
// ---------------------------------------------------------------------------

interface RestRepo extends RepoRef {
  node_id: string;
}

/** Re-lists the repositories of one installation and adds/removes rows accordingly. */
export async function reconcileInstallation(
  ctx: Ctx,
  app: AppConfig,
  installationId: number,
  tokenRow?: { access_token?: string | null; access_token_expires_at?: number | null },
): Promise<{ added: number; removed: number; complete: boolean }> {
  const token = await installationToken(ctx, app, installationId, tokenRow);
  const listed: RestRepo[] = [];
  let complete = false;
  for (let page = 1; page <= 20; page++) {
    if (ctx.remaining < 3) break;
    const res = await ghJson<{ total_count: number; repositories: RestRepo[] }>(ctx, `/installation/repositories?per_page=100&page=${page}`, {
      token,
    });
    listed.push(...res.repositories);
    if (res.repositories.length < 100 || listed.length >= res.total_count) {
      complete = true;
      break;
    }
  }
  const t = Date.now();
  const known = await ctx.all<{ id: number }>("SELECT id FROM repositories WHERE installation_id = ?1", installationId);
  const knownIds = new Set(known.map((r) => r.id));
  const listedIds = new Set(listed.map((r) => r.id));
  const statements: D1PreparedStatement[] = listed.map((r) => upsertRepoStmt(ctx, installationId, r, t, false));
  const removed = complete ? [...knownIds].filter((id) => !listedIds.has(id)) : [];
  statements.push(...deleteReposStmts(ctx, removed));
  if (complete) statements.push(ctx.stmt("UPDATE installations SET reconciled_at = ?2 WHERE id = ?1", installationId, t));
  statements.push(...takeTokenWrites(ctx));
  await batchInChunks(ctx, statements);
  return { added: listed.filter((r) => !knownIds.has(r.id)).length, removed: removed.length, complete };
}

/** Lists all installations of the app (JWT) and adds/removes rows accordingly. */
export async function reconcileInstallations(ctx: Ctx, app: AppConfig, jwt: string): Promise<void> {
  const listed: (InstallationRef & { id: number })[] = [];
  let complete = false;
  for (let page = 1; page <= 10; page++) {
    const res = await ghJson<(InstallationRef & { id: number })[]>(ctx, `/app/installations?per_page=100&page=${page}`, { token: jwt });
    listed.push(...res);
    if (res.length < 100) {
      complete = true;
      break;
    }
  }
  const t = Date.now();
  const known = await ctx.all<{ id: number }>("SELECT id FROM installations");
  const listedIds = new Set(listed.map((i) => i.id));
  const statements = listed.map((i) => upsertInstallationStmt(ctx, i, t));
  if (complete) {
    for (const k of known) if (!listedIds.has(k.id)) statements.push(...deleteInstallationStmts(ctx, k.id));
  }
  await batchInChunks(ctx, statements);
}

/** Runs statements as several D1 batches (one subrequest each). */
export async function batchInChunks(ctx: Ctx, statements: D1PreparedStatement[], size = 100): Promise<void> {
  for (let i = 0; i < statements.length; i += size) await ctx.batch(statements.slice(i, i + size));
}
