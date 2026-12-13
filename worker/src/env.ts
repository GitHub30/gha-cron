export interface Env {
  DB: D1Database;
  /** URL of the GitHub Pages UI, e.g. https://owner.github.io/gha-cron/ */
  PAGES_URL: string;
  /** Extra origins allowed to call the API / receive login redirects (comma separated). */
  ALLOWED_ORIGINS?: string;
  /** Secret that protects /setup (GitHub App creation). */
  SETUP_TOKEN?: string;
  /** Overrides for tests / GitHub Enterprise. */
  GITHUB_API_URL?: string;
  GITHUB_URL?: string;
  /** Subrequests (fetch + D1 queries) allowed per invocation. Free plan = 50, Paid = 10000. */
  SUBREQUEST_LIMIT?: string;
  /** Optional: GitHub App credentials as secrets instead of the /setup flow. */
  GITHUB_APP_ID?: string;
  GITHUB_APP_SLUG?: string;
  GITHUB_APP_NAME?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  GITHUB_PRIVATE_KEY?: string;
  GITHUB_WEBHOOK_SECRET?: string;
}

export class BudgetExceeded extends Error {
  constructor() {
    super("subrequest budget exhausted for this invocation");
  }
}

/** Per-invocation context: counts subrequests so we stay under the Workers limit. */
export class Ctx {
  readonly env: Env;
  limit: number;
  used = 0;
  readonly apiBase: string;
  readonly webBase: string;

  constructor(env: Env, limit?: number) {
    this.env = env;
    const configured = Number(env.SUBREQUEST_LIMIT);
    // Keep a little headroom below the platform limit.
    this.limit = limit ?? (Number.isFinite(configured) && configured > 0 ? Math.max(5, configured - 5) : 45);
    this.apiBase = (env.GITHUB_API_URL || "https://api.github.com").replace(/\/+$/, "");
    this.webBase = (env.GITHUB_URL || "https://github.com").replace(/\/+$/, "");
  }

  get remaining(): number {
    return this.limit - this.used;
  }

  /** Move up to `n` units of this invocation's budget to a new context for work that runs alongside. */
  split(n: number): Ctx {
    const moved = Math.max(0, Math.min(n, this.remaining));
    this.limit -= moved;
    return new Ctx(this.env, moved);
  }

  spend(n = 1): void {
    if (this.used + n > this.limit) throw new BudgetExceeded();
    this.used += n;
  }

  // ---- D1 helpers (each call is one subrequest; a batch is one subrequest) ----

  async all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]> {
    this.spend();
    const res = await this.env.DB.prepare(sql).bind(...params).all<T>();
    return res.results ?? [];
  }

  async first<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T | null> {
    this.spend();
    return (await this.env.DB.prepare(sql).bind(...params).first<T>()) ?? null;
  }

  async run(sql: string, ...params: unknown[]): Promise<D1Result> {
    this.spend();
    return this.env.DB.prepare(sql).bind(...params).run();
  }

  stmt(sql: string, ...params: unknown[]): D1PreparedStatement {
    return this.env.DB.prepare(sql).bind(...params);
  }

  async batch(statements: D1PreparedStatement[]): Promise<D1Result[]> {
    if (statements.length === 0) return [];
    this.spend();
    return this.env.DB.batch(statements);
  }
}

// ---- HTTP helpers ----

export function json(data: unknown, status = 200, headers: HeadersInit = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...headers },
  });
}

export function html(body: string, status = 200): Response {
  return new Response(body, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "x-frame-options": "DENY",
      "referrer-policy": "no-referrer",
    },
  });
}

export function escapeHtml(s: unknown): string {
  return String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** Origins that may call the API and receive OAuth redirects. */
export function allowedOrigins(env: Env): string[] {
  const list: string[] = [];
  try {
    list.push(new URL(env.PAGES_URL).origin);
  } catch {
    /* ignore */
  }
  for (const o of (env.ALLOWED_ORIGINS || "").split(",")) {
    const t = o.trim();
    if (!t) continue;
    try {
      list.push(new URL(t).origin);
    } catch {
      /* ignore */
    }
  }
  return list;
}

export function isAllowedOrigin(env: Env, origin: string | null): boolean {
  if (!origin) return false;
  return allowedOrigins(env).includes(origin);
}

/**
 * Where a login may send the user (with the token in the URL fragment): only pages under
 * PAGES_URL, or under an origin listed in ALLOWED_ORIGINS. Anything else falls back to PAGES_URL.
 */
export function safeReturnTo(env: Env, value: string | null): string {
  const fallback = env.PAGES_URL;
  if (!value) return fallback;
  try {
    const u = new URL(value);
    u.hash = "";
    const href = u.toString();
    if (href.startsWith(env.PAGES_URL)) return href;
    const extra = (env.ALLOWED_ORIGINS || "")
      .split(",")
      .map((o) => o.trim())
      .filter(Boolean)
      .map((o) => {
        try {
          return new URL(o).origin;
        } catch {
          return "";
        }
      });
    if (extra.includes(u.origin)) return href;
  } catch {
    /* fall through */
  }
  return fallback;
}

export function timingSafeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  let diff = ea.length ^ eb.length;
  for (let i = 0; i < Math.max(ea.length, eb.length); i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  return diff === 0;
}

export function getCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie") || "";
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === name) return decodeURIComponent(part.slice(eq + 1).trim());
  }
  return null;
}

export function redirect(location: string, headers: Record<string, string> = {}): Response {
  return new Response(null, { status: 302, headers: { location, "cache-control": "no-store", ...headers } });
}

export function now(): number {
  return Date.now();
}
