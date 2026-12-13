import { loadApp, saveApp, type StoredApp } from "./config";
import { randomHex, signToken, verifyToken } from "./crypto";
import { Ctx, escapeHtml, html, timingSafeEqual, type Env } from "./env";
import { ghJson } from "./github";

function page(title: string, body: string, status = 200): Response {
  return html(
    `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)} - gha-cron</title>
<style>
  :root { color-scheme: light dark; --accent: #2563eb; }
  body { font-family: system-ui, -apple-system, "Segoe UI", sans-serif; max-width: 46rem; margin: 2.5rem auto; padding: 0 1.25rem; line-height: 1.7; }
  h1 { font-size: 1.5rem; } code, pre { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: .9em; }
  pre { background: rgba(127,127,127,.12); padding: .75rem 1rem; border-radius: 8px; overflow-x: auto; }
  label { display: block; margin: 1rem 0 .25rem; font-weight: 600; }
  input[type=text] { width: 100%; padding: .5rem .6rem; border: 1px solid rgba(127,127,127,.5); border-radius: 6px; font: inherit; box-sizing: border-box; }
  .hint { font-size: .85rem; opacity: .75; margin: .2rem 0 0; }
  .btn { display: inline-block; background: var(--accent); color: #fff; padding: .6rem 1.1rem; border-radius: 8px; border: 0; font: inherit; font-weight: 600; text-decoration: none; cursor: pointer; margin: 1.25rem .5rem 0 0; }
  .btn.secondary { background: transparent; color: var(--accent); border: 1px solid var(--accent); }
  .ok { border-left: 4px solid #16a34a; padding: .25rem 1rem; } .warn { border-left: 4px solid #d97706; padding: .25rem 1rem; }
  table { border-collapse: collapse; } td { padding: .2rem .8rem .2rem 0; vertical-align: top; }
</style></head><body>${body}</body></html>`,
    status,
  );
}

/** JSON that is safe to embed inside a <script> element. */
function scriptJson(v: unknown): string {
  return JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

function setupSecret(env: Env): string {
  return `setup-state:${env.SETUP_TOKEN}`;
}

function checkToken(env: Env, token: string | null): Response | null {
  if (!env.SETUP_TOKEN) {
    return page(
      "Setup",
      `<h1>セットアップ用トークンが未設定です</h1>
       <p>Worker に <code>SETUP_TOKEN</code> シークレットを設定してから <code>/setup?token=…</code> を開いてください。</p>
       <pre>npx wrangler secret put SETUP_TOKEN</pre>`,
      503,
    );
  }
  if (!token || !timingSafeEqual(token, env.SETUP_TOKEN)) {
    return page("Setup", `<h1>403</h1><p>セットアップ用トークンが正しくありません。</p>`, 403);
  }
  return null;
}

/** GET /setup?token=… — creates the GitHub App with the manifest flow. */
export async function handleSetup(request: Request, env: Env, url: URL): Promise<Response> {
  const denied = checkToken(env, url.searchParams.get("token"));
  if (denied) return denied;
  const ctx = new Ctx(env);
  const app = await loadApp(ctx);
  const origin = url.origin;
  const token = url.searchParams.get("token")!;

  if (app && url.searchParams.get("force") !== "1") {
    const install = `${app.htmlUrl}/installations/new`;
    return page(
      "Setup",
      `<h1>GitHub App は設定済みです</h1>
       <div class="ok"><table>
         <tr><td>App</td><td><a href="${escapeHtml(app.htmlUrl)}">${escapeHtml(app.name)}</a> (id ${app.id})</td></tr>
         <tr><td>オーナー</td><td>${escapeHtml(app.ownerLogin ?? "-")}</td></tr>
         <tr><td>認証情報</td><td>${app.source === "env" ? "Worker シークレット" : "D1 (/setup で作成)"}</td></tr>
         <tr><td>Webhook URL</td><td><code>${escapeHtml(origin)}/webhook</code></td></tr>
       </table></div>
       <a class="btn" href="${escapeHtml(install)}">リポジトリにインストール</a>
       <a class="btn secondary" href="${escapeHtml(env.PAGES_URL)}">管理画面 (GitHub Pages) を開く</a>
       ${
         app.source === "setup"
           ? `<p class="hint" style="margin-top:2rem">別の GitHub App を作り直す場合: <a href="?token=${encodeURIComponent(token)}&force=1">再作成</a> (今の App の設定は上書きされます。古い App は GitHub 側で削除してください)</p>`
           : ""
       }`,
    );
  }

  const state = await signToken(setupSecret(env), { t: Date.now(), n: randomHex(8) });
  const defaultName = `gha-cron-${randomHex(3)}`;
  const manifestBase = {
    url: env.PAGES_URL,
    description: "Dispatches GitHub Actions workflows on time from Cloudflare Workers, driven by #cf-cron comments in workflow files.",
    hook_attributes: { url: `${origin}/webhook`, active: true },
    redirect_url: `${origin}/setup/callback`,
    callback_urls: [`${origin}/auth/callback`],
    request_oauth_on_install: true,
    default_permissions: { actions: "write", contents: "read", metadata: "read" },
    default_events: ["push", "repository"],
  };
  return page(
    "Setup",
    `<h1>GitHub App を作成</h1>
     <p>この Worker 用の GitHub App を GitHub 上に作成します。ボタンを押すと GitHub の確認画面に移動するので、そのまま「Create GitHub App」を押してください。
     作成後は自動でこの Worker に戻り、秘密鍵などの認証情報が Worker の D1 に保存されます。</p>
     <form id="f">
       <label for="name">App 名</label>
       <input type="text" id="name" value="${escapeHtml(defaultName)}" maxlength="34" required>
       <p class="hint">GitHub 全体で一意である必要があります (34文字まで)。</p>
       <label for="org">Organization (任意)</label>
       <input type="text" id="org" placeholder="空欄なら個人アカウントに作成">
       <label><input type="checkbox" id="public"> 誰でもインストールできる公開 App にする</label>
       <p class="hint">オフなら App のオーナーのアカウントにだけインストールできます。</p>
       <button class="btn" type="submit">GitHub で App を作成する</button>
     </form>
     <h2 style="font-size:1.1rem;margin-top:2rem">作成される App の設定</h2>
     <pre id="preview"></pre>
     <script>
       const base = ${scriptJson(manifestBase)};
       const state = ${scriptJson(state)};
       const github = ${scriptJson(ctx.webBase)};
       const $ = (id) => document.getElementById(id);
       function manifest() { return { name: $("name").value.trim(), public: $("public").checked, ...base }; }
       function render() { $("preview").textContent = JSON.stringify(manifest(), null, 2); }
       ["name", "org", "public"].forEach((id) => $(id).addEventListener("input", render));
       render();
       $("f").addEventListener("submit", (ev) => {
         ev.preventDefault();
         const org = $("org").value.trim();
         const form = document.createElement("form");
         form.method = "post";
         form.action = (org ? github + "/organizations/" + encodeURIComponent(org) + "/settings/apps/new" : github + "/settings/apps/new") + "?state=" + encodeURIComponent(state);
         const input = document.createElement("input");
         input.type = "hidden"; input.name = "manifest"; input.value = JSON.stringify(manifest());
         form.appendChild(input); document.body.appendChild(form); form.submit();
       });
     </script>`,
  );
}

/** GET /setup/callback?code=…&state=… — GitHub redirects here after the app was created. */
export async function handleSetupCallback(request: Request, env: Env, url: URL): Promise<Response> {
  if (!env.SETUP_TOKEN) return checkToken(env, null)!;
  const st = await verifyToken(setupSecret(env), url.searchParams.get("state"), 60 * 60_000);
  if (!st) return page("Setup", `<h1>403</h1><p>state が不正か期限切れです。<code>/setup</code> からやり直してください。</p>`, 403);
  const code = url.searchParams.get("code");
  if (!code || !/^[A-Za-z0-9_-]+$/.test(code)) return page("Setup", "<h1>400</h1><p>code がありません。</p>", 400);

  const ctx = new Ctx(env);
  let created: StoredApp;
  try {
    created = await ghJson<StoredApp>(ctx, `/app-manifests/${code}/conversions`, { method: "POST" });
  } catch (e) {
    return page("Setup", `<h1>App の作成に失敗しました</h1><p>${escapeHtml((e as Error).message)}</p><p>code は1時間以内に一度だけ使えます。<code>/setup</code> からやり直してください。</p>`, 502);
  }
  const stored: StoredApp = {
    id: created.id,
    slug: created.slug,
    name: created.name,
    client_id: created.client_id,
    client_secret: created.client_secret,
    webhook_secret: created.webhook_secret,
    pem: created.pem,
    html_url: created.html_url,
    owner: created.owner ? { login: created.owner.login, type: created.owner.type } : null,
    public: (created as { public?: boolean }).public,
    created_at: Date.now(),
  };
  await saveApp(ctx, stored);
  const install = `${stored.html_url}/installations/new`;
  return page(
    "Setup",
    `<h1>GitHub App を作成しました 🎉</h1>
     <div class="ok"><p><a href="${escapeHtml(stored.html_url)}">${escapeHtml(stored.name)}</a> の認証情報を保存しました。</p></div>
     <p>次に、cron を使いたいリポジトリに App をインストールしてください。インストール後は GitHub Pages の管理画面に自動で戻ります。</p>
     <a class="btn" href="${escapeHtml(install)}">リポジトリにインストール</a>
     <a class="btn secondary" href="${escapeHtml(env.PAGES_URL)}">管理画面を開く</a>`,
  );
}
