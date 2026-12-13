import { handleApi, VERSION } from "./api";
import { handleCallback, handleLogin, handleLogout } from "./auth";
import { loadApp } from "./config";
import { BudgetExceeded, Ctx, escapeHtml, html, HttpError, isAllowedOrigin, json, type Env } from "./env";
import { GitHubError } from "./github";
import { tick } from "./scheduler";
import { handleSetup, handleSetupCallback } from "./setup";
import { handleWebhook } from "./webhook";

function withCors(request: Request, env: Env, res: Response): Response {
  const origin = request.headers.get("origin");
  if (!isAllowedOrigin(env, origin)) return res;
  const out = new Response(res.body, res);
  out.headers.set("access-control-allow-origin", origin!);
  out.headers.set("vary", "Origin");
  out.headers.set("access-control-allow-headers", "authorization, content-type");
  out.headers.set("access-control-allow-methods", "GET, POST, OPTIONS");
  out.headers.set("access-control-max-age", "86400");
  return out;
}

function errorResponse(e: unknown): Response {
  if (e instanceof HttpError) return json({ error: e.message }, e.status);
  if (e instanceof GitHubError) return json({ error: `GitHub API: ${e.message}` }, e.status >= 500 ? 502 : e.status === 401 ? 502 : e.status);
  if (e instanceof BudgetExceeded) return json({ error: "処理が多すぎるため途中で止めました。少し待ってから再読み込みしてください" }, 503);
  console.error(e);
  return json({ error: "internal error" }, 500);
}

async function landing(env: Env, url: URL): Promise<Response> {
  const app = await loadApp(new Ctx(env));
  return html(`<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>gha-cron worker</title>
<body style="font-family:system-ui;max-width:42rem;margin:3rem auto;padding:0 1.25rem;line-height:1.7">
<h1>gha-cron worker</h1>
<p>GitHub Actions の <code>#cf-cron:</code> コメントを読み取り、Cloudflare の Cron Trigger から毎分 <code>workflow_dispatch</code> を送る GitHub App のバックエンドです。</p>
<ul>
  <li>状態: ${app ? `GitHub App <a href="${escapeHtml(app.htmlUrl)}">${escapeHtml(app.name)}</a> に接続済み` : "GitHub App 未設定 (/setup?token=… で作成)"}</li>
  <li>管理画面: <a href="${escapeHtml(env.PAGES_URL)}">${escapeHtml(env.PAGES_URL)}</a></li>
  <li>Webhook: <code>${escapeHtml(url.origin)}/webhook</code></li>
  <li>バージョン: ${VERSION}</li>
</ul></body></html>`);
}

export default {
  async fetch(request: Request, env: Env, ectx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    try {
      if (path === "/webhook") {
        if (request.method !== "POST") return json({ error: "POST only" }, 405);
        return await handleWebhook(request, env, ectx);
      }
      if (path.startsWith("/api/") || path === "/auth/logout") {
        if (request.method === "OPTIONS") return withCors(request, env, new Response(null, { status: 204 }));
        let res: Response;
        try {
          res = path === "/auth/logout" ? await handleLogout(request, env) : await handleApi(request, env, ectx, url);
        } catch (e) {
          res = errorResponse(e);
        }
        res.headers.set("cache-control", "no-store");
        return withCors(request, env, res);
      }
      if (path === "/auth/login") return await handleLogin(request, env, url);
      if (path === "/auth/callback") return await handleCallback(request, env, url);
      if (path === "/setup") return await handleSetup(request, env, url);
      if (path === "/setup/callback") return await handleSetupCallback(request, env, url);
      if (path === "/health") return json({ ok: true, version: VERSION });
      if (path === "/") return await landing(env, url);
      return json({ error: "not found" }, 404);
    } catch (e) {
      return errorResponse(e);
    }
  },

  async scheduled(controller: ScheduledController, env: Env, _ectx: ExecutionContext): Promise<void> {
    const r = await tick(env, controller.scheduledTime);
    if (r.due || r.synced || r.failed) console.log("tick", JSON.stringify(r));
  },
} satisfies ExportedHandler<Env>;
