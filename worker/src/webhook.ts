import { loadApp } from "./config";
import { verifyWebhookSignature } from "./crypto";
import { Ctx, json, type Env } from "./env";
import { isWorkflowPath } from "./parse";
import {
  deleteInstallationStmts,
  deleteReposStmts,
  processSyncQueue,
  reconcileInstallation,
  requestSyncStmt,
  upsertInstallationStmt,
  upsertRepoStmt,
  type InstallationRef,
  type RepoRef,
} from "./sync";

interface PushPayload {
  ref: string;
  after: string;
  deleted?: boolean;
  forced?: boolean;
  created?: boolean;
  commits?: { added?: string[]; modified?: string[]; removed?: string[] }[];
  head_commit?: { added?: string[]; modified?: string[]; removed?: string[] } | null;
  repository: RepoRef & { default_branch: string; owner?: unknown };
  installation?: { id: number };
}

/** True when a push to the default branch may have changed .github/workflows/*.yml|yaml. */
export function pushTouchesWorkflows(p: PushPayload): boolean {
  if (p.deleted) return false;
  if (p.ref !== `refs/heads/${p.repository.default_branch}`) return false;
  const commits = p.commits ?? [];
  // Webhook payloads list at most 20 commits; force pushes / new branches can change files without listing them.
  if (p.forced || p.created || commits.length >= 20) return true;
  const all = [...commits, ...(p.head_commit ? [p.head_commit] : [])];
  return all.some((c) => [...(c.added ?? []), ...(c.modified ?? []), ...(c.removed ?? [])].some(isWorkflowPath));
}

export async function handleWebhook(request: Request, env: Env, ectx: ExecutionContext): Promise<Response> {
  const ctx = new Ctx(env);
  const app = await loadApp(ctx);
  if (!app) return json({ error: "GitHub App is not configured yet" }, 503);

  const body = await request.arrayBuffer();
  if (!(await verifyWebhookSignature(app.webhookSecret, body, request.headers.get("x-hub-signature-256")))) {
    return json({ error: "invalid signature" }, 401);
  }
  const event = request.headers.get("x-github-event") || "";
  let payload: Record<string, any>;
  try {
    payload = JSON.parse(new TextDecoder().decode(body));
  } catch {
    return json({ error: "invalid JSON" }, 400);
  }
  const action: string = payload.action || "";
  const t = Date.now();
  const statements: D1PreparedStatement[] = [];
  let syncRepoIds: number[] | null = null; // sync these right away (in waitUntil)
  let reconcileId: number | null = null;
  let note = "ignored";

  if (event === "ping") return json({ ok: true, pong: true });

  if (event === "installation") {
    const inst = payload.installation as InstallationRef;
    if (action === "deleted") {
      statements.push(...deleteInstallationStmts(ctx, inst.id));
      note = "installation removed";
    } else {
      statements.push(upsertInstallationStmt(ctx, inst, t));
      if (action === "created" || action === "new_permissions_accepted" || action === "unsuspend") {
        const repos = (payload.repositories ?? []) as RepoRef[];
        for (const r of repos) statements.push(upsertRepoStmt(ctx, inst.id, r, t, true));
        if (action !== "created") statements.push(ctx.stmt("UPDATE repositories SET needs_sync = 1, next_sync_at = 0, sync_gen = sync_gen + 1 WHERE installation_id = ?1", inst.id));
        statements.push(ctx.stmt("UPDATE installations SET reconciled_at = NULL WHERE id = ?1", inst.id));
        reconcileId = inst.id;
        syncRepoIds = repos.map((r) => r.id);
      }
      note = `installation ${action}`;
    }
  } else if (event === "installation_repositories") {
    const inst = payload.installation as InstallationRef;
    statements.push(upsertInstallationStmt(ctx, inst, t));
    const added = (payload.repositories_added ?? []) as RepoRef[];
    const removed = (payload.repositories_removed ?? []) as RepoRef[];
    for (const r of added) statements.push(upsertRepoStmt(ctx, inst.id, r, t, true));
    statements.push(...deleteReposStmts(ctx, removed.map((r) => r.id)));
    syncRepoIds = added.map((r) => r.id);
    note = `repositories +${added.length} -${removed.length}`;
  } else if (event === "push") {
    const p = payload as PushPayload;
    if (p.installation?.id && pushTouchesWorkflows(p)) {
      statements.push(upsertRepoStmt(ctx, p.installation.id, p.repository, t, false));
      statements.push(requestSyncStmt(ctx, p.repository.id, p.after));
      syncRepoIds = [p.repository.id];
      note = "workflows changed";
    } else {
      note = "push without workflow changes";
    }
  } else if (event === "repository") {
    const r = payload.repository as RepoRef;
    const instId: number | undefined = payload.installation?.id;
    if (action === "deleted") {
      statements.push(...deleteReposStmts(ctx, [r.id]));
    } else if (instId) {
      const requeue = action === "edited" ? !!payload.changes?.default_branch : ["created", "renamed", "transferred", "unarchived"].includes(action);
      statements.push(upsertRepoStmt(ctx, instId, r, t, requeue));
      if (requeue) syncRepoIds = [r.id];
    }
    note = `repository ${action}`;
  }

  if (statements.length) await ctx.batch(statements);

  if (syncRepoIds !== null || reconcileId !== null) {
    ectx.waitUntil(
      (async () => {
        try {
          if (reconcileId !== null && ctx.remaining > 10) {
            await reconcileInstallation(ctx, app, reconcileId);
          }
          if (syncRepoIds && syncRepoIds.length) await processSyncQueue(ctx, app, { repoIds: syncRepoIds, maxRepos: 30 });
          else if (reconcileId !== null) await processSyncQueue(ctx, app, { maxRepos: 30 });
        } catch (e) {
          console.error(`webhook follow-up (${event}) failed`, e);
        }
      })(),
    );
  }
  return json({ ok: true, event, action, note }, 202);
}
