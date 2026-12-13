import type { AppConfig } from "./config";
import { signRs256Jwt } from "./crypto";
import type { Ctx } from "./env";

export const API_VERSION = "2022-11-28";
const USER_AGENT = "gha-cron-worker";

export class GitHubError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly body?: unknown,
  ) {
    super(message);
  }
}

export interface GhRequest {
  method?: string;
  token?: string;
  /** "Basic base64" credentials instead of a bearer token. */
  basic?: string;
  body?: unknown;
  accept?: string;
}

/** Low-level request to the GitHub REST/GraphQL API. Counts against the subrequest budget. */
export async function ghFetch(ctx: Ctx, path: string, req: GhRequest = {}): Promise<Response> {
  ctx.spend();
  const url = /^https?:\/\//.test(path) ? path : `${ctx.apiBase}${path}`;
  const headers: Record<string, string> = {
    accept: req.accept || "application/vnd.github+json",
    "user-agent": USER_AGENT,
    "x-github-api-version": API_VERSION,
  };
  if (req.token) headers.authorization = `Bearer ${req.token}`;
  if (req.basic) headers.authorization = `Basic ${req.basic}`;
  let body: string | undefined;
  if (req.body !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(req.body);
  }
  return fetch(url, { method: req.method || (body ? "POST" : "GET"), headers, body });
}

export async function errorMessage(res: Response): Promise<{ message: string; body: unknown }> {
  const text = await res.text().catch(() => "");
  let body: unknown = text;
  let message = `${res.status} ${res.statusText}`.trim();
  try {
    body = JSON.parse(text);
    const b = body as { message?: string; errors?: unknown };
    if (b && typeof b.message === "string") {
      message = `${res.status} ${b.message}`;
      if (Array.isArray(b.errors) && b.errors.length) {
        message += `: ${b.errors.map((x) => (typeof x === "string" ? x : (x as { message?: string }).message || JSON.stringify(x))).join(", ")}`;
      }
    }
  } catch {
    if (text) message += `: ${text.slice(0, 200)}`;
  }
  return { message, body };
}

export async function ghJson<T>(ctx: Ctx, path: string, req: GhRequest = {}): Promise<T> {
  const res = await ghFetch(ctx, path, req);
  if (!res.ok) {
    const { message, body } = await errorMessage(res);
    throw new GitHubError(res.status, message, body);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

// ---- App authentication ----

let jwtCache: { appId: number; jwt: string; exp: number } | null = null;

export async function appJwt(app: AppConfig): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  if (jwtCache && jwtCache.appId === app.id && jwtCache.exp - 60 > nowSec) return jwtCache.jwt;
  const exp = nowSec + 9 * 60;
  const jwt = await signRs256Jwt(app.privateKey, { iat: nowSec - 60, exp, iss: String(app.id) });
  jwtCache = { appId: app.id, jwt, exp };
  return jwt;
}

export interface CachedToken {
  token: string;
  expiresAt: number;
}

const tokenCache = new Map<number, CachedToken>();
/** Tokens minted during this invocation, persisted to D1 by the caller (flushTokenWrites). */
const pendingTokenWrites = new Map<number, CachedToken>();
const TOKEN_MARGIN_MS = 5 * 60_000;

/**
 * Installation access token, reused from memory, then from the D1 row the caller already read
 * (installations.access_token), and only minted through the API when both are stale.
 */
export async function installationToken(
  ctx: Ctx,
  app: AppConfig,
  installationId: number,
  fromDb?: { access_token?: string | null; access_token_expires_at?: number | null },
): Promise<string> {
  const t = Date.now();
  const mem = tokenCache.get(installationId);
  if (mem && mem.expiresAt - TOKEN_MARGIN_MS > t) return mem.token;
  if (fromDb?.access_token && (fromDb.access_token_expires_at ?? 0) - TOKEN_MARGIN_MS > t) {
    const c = { token: fromDb.access_token, expiresAt: fromDb.access_token_expires_at! };
    tokenCache.set(installationId, c);
    return c.token;
  }
  const jwt = await appJwt(app);
  const res = await ghJson<{ token: string; expires_at: string }>(ctx, `/app/installations/${installationId}/access_tokens`, {
    method: "POST",
    token: jwt,
  });
  const c = { token: res.token, expiresAt: Date.parse(res.expires_at) || t + 55 * 60_000 };
  tokenCache.set(installationId, c);
  pendingTokenWrites.set(installationId, c);
  return c.token;
}

export function forgetInstallationToken(installationId: number): void {
  tokenCache.delete(installationId);
  pendingTokenWrites.delete(installationId);
}

/** D1 statements that persist freshly minted tokens; append them to the next batch you run. */
export function takeTokenWrites(ctx: Ctx): D1PreparedStatement[] {
  const out: D1PreparedStatement[] = [];
  for (const [id, c] of pendingTokenWrites) {
    out.push(ctx.stmt("UPDATE installations SET access_token = ?1, access_token_expires_at = ?2 WHERE id = ?3", c.token, c.expiresAt, id));
  }
  pendingTokenWrites.clear();
  return out;
}

export function clearTokenCaches(): void {
  tokenCache.clear();
  pendingTokenWrites.clear();
  jwtCache = null;
}

// ---- GraphQL ----

export interface GraphQLResult<T> {
  data?: T | null;
  errors?: { message: string; type?: string; path?: (string | number)[] }[];
}

export async function graphql<T>(ctx: Ctx, token: string, query: string, variables: Record<string, unknown> = {}): Promise<GraphQLResult<T>> {
  const res = await ghFetch(ctx, "/graphql", { method: "POST", token, body: { query, variables } });
  if (!res.ok) {
    const { message, body } = await errorMessage(res);
    throw new GitHubError(res.status, message, body);
  }
  return (await res.json()) as GraphQLResult<T>;
}

// ---- workflow_dispatch ----

export interface DispatchResult {
  status: number;
  ok: boolean;
  error: string | null;
  runId: number | null;
  runUrl: string | null;
}

let runDetailsSupported = true;

export function workflowFileName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

export async function dispatchWorkflow(
  ctx: Ctx,
  token: string,
  fullName: string,
  workflowPath: string,
  ref: string,
  inputs: Record<string, string> | null,
): Promise<DispatchResult> {
  const path = `/repos/${fullName}/actions/workflows/${encodeURIComponent(workflowFileName(workflowPath))}/dispatches`;
  const send = async (withDetails: boolean) => {
    const body: Record<string, unknown> = { ref };
    if (inputs && Object.keys(inputs).length) body.inputs = inputs;
    if (withDetails) body.return_run_details = true;
    return ghFetch(ctx, path, { method: "POST", token, body });
  };
  try {
    let res = await send(runDetailsSupported);
    if (res.status === 422 && runDetailsSupported) {
      const { message } = await errorMessage(res);
      if (/return_run_details/i.test(message) && ctx.remaining > 0) {
        runDetailsSupported = false;
        res = await send(false);
      } else {
        return { status: res.status, ok: false, error: message, runId: null, runUrl: null };
      }
    }
    if (res.ok) {
      let runId: number | null = null;
      let runUrl: string | null = null;
      if (res.status === 200) {
        const b = (await res.json().catch(() => null)) as { workflow_run_id?: number; html_url?: string } | null;
        runId = b?.workflow_run_id ?? null;
        runUrl = b?.html_url ?? null;
      }
      return { status: res.status, ok: true, error: null, runId, runUrl };
    }
    const { message } = await errorMessage(res);
    return { status: res.status, ok: false, error: message, runId: null, runUrl: null };
  } catch (e) {
    return { status: 0, ok: false, error: `network error: ${(e as Error).message}`, runId: null, runUrl: null };
  }
}

// ---- OAuth (user-to-server) ----

export interface OAuthTokenResponse {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  refresh_token_expires_in?: number;
  token_type?: string;
  error?: string;
  error_description?: string;
}

export async function exchangeOAuthCode(ctx: Ctx, app: AppConfig, code: string, redirectUri: string): Promise<OAuthTokenResponse> {
  ctx.spend();
  const res = await fetch(`${ctx.webBase}/login/oauth/access_token`, {
    method: "POST",
    headers: { accept: "application/json", "content-type": "application/json", "user-agent": USER_AGENT },
    body: JSON.stringify({ client_id: app.clientId, client_secret: app.clientSecret, code, redirect_uri: redirectUri }),
  });
  const data = (await res.json().catch(() => ({ error: `HTTP ${res.status}` }))) as OAuthTokenResponse;
  return data;
}

export async function revokeUserToken(ctx: Ctx, app: AppConfig, accessToken: string): Promise<void> {
  const basic = btoa(`${app.clientId}:${app.clientSecret}`);
  const res = await ghFetch(ctx, `/applications/${app.clientId}/token`, { method: "DELETE", basic, body: { access_token: accessToken } });
  if (!res.ok && res.status !== 404) {
    const { message } = await errorMessage(res);
    throw new GitHubError(res.status, message);
  }
}
