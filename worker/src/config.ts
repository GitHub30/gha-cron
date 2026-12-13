import type { Ctx } from "./env";

export interface AppConfig {
  id: number;
  slug: string;
  name: string;
  clientId: string;
  clientSecret: string;
  webhookSecret: string;
  privateKey: string;
  htmlUrl: string;
  ownerLogin?: string;
  ownerType?: string;
  public?: boolean;
  source: "env" | "setup";
}

/** Shape stored in the config table under key "app" (raw manifest conversion response fields). */
export interface StoredApp {
  id: number;
  slug: string;
  name: string;
  client_id: string;
  client_secret: string;
  webhook_secret: string;
  pem: string;
  html_url: string;
  owner?: { login?: string; type?: string } | null;
  public?: boolean;
  created_at?: number;
}

let cached: { value: AppConfig | null; at: number } | null = null;
const CACHE_MS = 60_000;

export function clearAppCache(): void {
  cached = null;
}

function fromEnv(ctx: Ctx): AppConfig | null {
  const e = ctx.env;
  if (!e.GITHUB_APP_ID || !e.GITHUB_PRIVATE_KEY || !e.GITHUB_WEBHOOK_SECRET) return null;
  const slug = e.GITHUB_APP_SLUG || "";
  return {
    id: Number(e.GITHUB_APP_ID),
    slug,
    name: e.GITHUB_APP_NAME || slug,
    clientId: e.GITHUB_CLIENT_ID || "",
    clientSecret: e.GITHUB_CLIENT_SECRET || "",
    webhookSecret: e.GITHUB_WEBHOOK_SECRET,
    privateKey: e.GITHUB_PRIVATE_KEY,
    htmlUrl: slug ? `${ctx.webBase}/apps/${slug}` : "",
    source: "env",
  };
}

export function fromStored(s: StoredApp): AppConfig {
  return {
    id: Number(s.id),
    slug: s.slug,
    name: s.name,
    clientId: s.client_id,
    clientSecret: s.client_secret,
    webhookSecret: s.webhook_secret,
    privateKey: s.pem,
    htmlUrl: s.html_url,
    ownerLogin: s.owner?.login,
    ownerType: s.owner?.type,
    public: s.public,
    source: "setup",
  };
}

/** Loads the GitHub App credentials: Worker secrets win, otherwise the ones saved by /setup. */
export async function loadApp(ctx: Ctx): Promise<AppConfig | null> {
  const env = fromEnv(ctx);
  if (env) return env;
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.value;
  const row = await ctx.first<{ value: string }>("SELECT value FROM config WHERE key = 'app'");
  const value = row ? fromStored(JSON.parse(row.value) as StoredApp) : null;
  cached = { value, at: Date.now() };
  return value;
}

export async function saveApp(ctx: Ctx, app: StoredApp): Promise<void> {
  await ctx.run(
    "INSERT INTO config (key, value, updated_at) VALUES ('app', ?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
    JSON.stringify(app),
    Date.now(),
  );
  clearAppCache();
}
