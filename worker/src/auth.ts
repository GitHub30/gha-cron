import { loadApp, type AppConfig } from "./config";
import { randomHex, signToken, verifyToken } from "./crypto";
import { Ctx, escapeHtml, getCookie, html, json, redirect, safeReturnTo, type Env } from "./env";
import { exchangeOAuthCode, revokeUserToken } from "./github";

const NONCE_COOKIE = "gha_cron_oauth";

function stateSecret(app: AppConfig): string {
  return `oauth-state:${app.clientSecret}`;
}

function errorPage(env: Env, message: string, status = 400): Response {
  return html(
    `<!doctype html><meta charset="utf-8"><title>gha-cron</title>
     <body style="font-family:system-ui;max-width:40rem;margin:3rem auto;padding:0 1rem">
     <h1>ログインできませんでした</h1><p>${escapeHtml(message)}</p>
     <p><a href="${escapeHtml(env.PAGES_URL)}">gha-cron に戻る</a></p></body>`,
    status,
  );
}

/** GET /auth/login?return_to=… → GitHub's authorize page. */
export async function handleLogin(request: Request, env: Env, url: URL): Promise<Response> {
  const ctx = new Ctx(env);
  const app = await loadApp(ctx);
  if (!app || !app.clientId) return errorPage(env, "GitHub App がまだ設定されていません。", 503);
  const returnTo = safeReturnTo(env, url.searchParams.get("return_to"));
  const nonce = randomHex(16);
  const state = await signToken(stateSecret(app), { t: Date.now(), r: returnTo, n: nonce });
  const authorize = new URL(`${ctx.webBase}/login/oauth/authorize`);
  authorize.searchParams.set("client_id", app.clientId);
  authorize.searchParams.set("redirect_uri", `${url.origin}/auth/callback`);
  authorize.searchParams.set("state", state);
  return redirect(authorize.toString(), {
    "set-cookie": `${NONCE_COOKIE}=${nonce}; Path=/auth; Max-Age=900; HttpOnly; Secure; SameSite=Lax`,
  });
}

/**
 * GET /auth/callback — GitHub sends the user here after authorizing (and right after installing the
 * app, because the manifest sets request_oauth_on_install). We swap the code for a user access token
 * and hand it to the Pages UI in the URL fragment (never sent to any server).
 */
export async function handleCallback(request: Request, env: Env, url: URL): Promise<Response> {
  const ctx = new Ctx(env);
  const app = await loadApp(ctx);
  if (!app) return errorPage(env, "GitHub App がまだ設定されていません。", 503);
  const clearCookie = { "set-cookie": `${NONCE_COOKIE}=; Path=/auth; Max-Age=0; HttpOnly; Secure; SameSite=Lax` };

  const p = url.searchParams;
  const setupAction = p.get("setup_action");
  let returnTo = env.PAGES_URL;
  const stateParam = p.get("state");
  if (stateParam) {
    const st = await verifyToken<{ t: number; r: string; n: string }>(stateSecret(app), stateParam, 15 * 60_000);
    const nonce = getCookie(request, NONCE_COOKIE);
    if (!st || !nonce || st.n !== nonce) {
      return errorPage(env, "ログインの有効期限が切れたか、別のブラウザで開かれました。もう一度ログインしてください。");
    }
    returnTo = safeReturnTo(env, st.r);
  } else if (!setupAction) {
    return errorPage(env, "state パラメータがありません。");
  }

  const frag = new URLSearchParams();
  if (p.get("installation_id")) frag.set("installation_id", p.get("installation_id")!);
  if (setupAction) frag.set("setup_action", setupAction);

  if (p.get("error")) {
    frag.set("error", p.get("error_description") || p.get("error")!);
    return redirect(`${returnTo}#${frag}`, clearCookie);
  }
  const code = p.get("code");
  if (!code) {
    // e.g. "Request user authorization" disabled: just go back to the UI.
    return redirect(`${returnTo}#${frag}`, clearCookie);
  }
  const tok = await exchangeOAuthCode(ctx, app, code, `${url.origin}/auth/callback`);
  if (!tok.access_token) {
    frag.set("error", tok.error_description || tok.error || "token exchange failed");
    return redirect(`${returnTo}#${frag}`, clearCookie);
  }
  frag.set("access_token", tok.access_token);
  if (tok.expires_in) frag.set("expires_in", String(tok.expires_in));
  return redirect(`${returnTo}#${frag}`, clearCookie);
}

/** POST /auth/logout (Authorization: Bearer <user token>) — revokes the token at GitHub. */
export async function handleLogout(request: Request, env: Env): Promise<Response> {
  const ctx = new Ctx(env);
  const app = await loadApp(ctx);
  const auth = request.headers.get("authorization") || "";
  if (app && app.clientId && app.clientSecret && auth.startsWith("Bearer ")) {
    try {
      await revokeUserToken(ctx, app, auth.slice(7).trim());
    } catch (e) {
      return json({ ok: false, error: (e as Error).message }, 502);
    }
  }
  return json({ ok: true });
}
