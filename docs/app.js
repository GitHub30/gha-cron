// gha-cron site runtime (copied to docs/app.js by site/build.mjs, which also versions the import).
// No innerHTML and no style attributes: every text goes through the DOM as text (CSP + XSS safety).
import { MESSAGES, describe, messagesFor, nextRuns, parseSpec } from "./vendor/cf-cron.js?v=a4da4ed016";

const D = JSON.parse(document.getElementById("page-data").textContent);
const S = D.strings;
const MSG = messagesFor(D.lang);
const root = document.documentElement;
const $ = (sel) => document.querySelector(sel);
const NS = "http://www.w3.org/2000/svg";

const AUTH_KEY = "gha-cron:auth";
const USER_KEY = "gha-cron:user";
const EXPIRED_KEY = "gha-cron:expired";
// Intl objects are created on first use: the first one loads locale data, which is slow on phones.
let localTzValue;
function localTz() {
  if (localTzValue === undefined) {
    try {
      localTzValue = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    } catch {
      localTzValue = "UTC";
    }
  }
  return localTzValue;
}
const isLocalPage = ["localhost", "127.0.0.1"].includes(location.hostname);
// For local development only: ?api=http://127.0.0.1:8799 (ignored on the real site).
const API_BASE = (() => {
  const q = new URLSearchParams(location.search).get("api");
  return isLocalPage && q && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(q) ? q : D.apiBase;
})();
const loginUrl = () => `${API_BASE}/auth/login?return_to=${encodeURIComponent(isLocalPage ? location.origin + location.pathname : D.url)}`;

// ---------------------------------------------------------------- storage that never throws
function storage(kind) {
  try {
    return window[kind] || null;
  } catch {
    return null;
  }
}
const makeStore = (kind) => ({
  get(k) {
    try {
      return storage(kind)?.getItem(k) ?? null;
    } catch {
      return null;
    }
  },
  set(k, v) {
    try {
      storage(kind)?.setItem(k, v);
    } catch {
      /* full or blocked */
    }
  },
  del(k) {
    try {
      storage(kind)?.removeItem(k);
    } catch {
      /* blocked */
    }
  },
});
const local = makeStore("localStorage");
const session = makeStore("sessionStorage");

// ---------------------------------------------------------------- text and numbers
const fill = (s, v = {}) => String(s).replace(/\{(\w+)\}/g, (m, k) => (k in v ? String(v[k]) : m));
/** Like fill(), but the values may be DOM nodes: returns a list for h() / set(). */
function tpl(s, v = {}) {
  const out = [];
  let last = 0;
  String(s).replace(/\{(\w+)\}/g, (m, k, i) => {
    out.push(s.slice(last, i), k in v ? v[k] : m);
    last = i + m.length;
    return m;
  });
  out.push(s.slice(last));
  return out;
}
let nfValue, prValue, rtfValue;
const num = (n) => (nfValue ??= new Intl.NumberFormat(D.intl)).format(n);
const plural = (forms, n) => fill(forms[(prValue ??= new Intl.PluralRules(D.intl)).select(n)] ?? forms.other, { n: num(n) });

const dtfCache = new Map();
function fmt(ts, tz = localTz(), year = false) {
  const key = `${tz}|${year}`;
  let f = dtfCache.get(key);
  if (!f) {
    const opts = { ...(year ? { year: "numeric" } : {}), month: "short", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
    try {
      f = new Intl.DateTimeFormat(D.intl, { ...opts, timeZone: tz });
    } catch {
      f = new Intl.DateTimeFormat(D.intl, opts);
    }
    dtfCache.set(key, f);
  }
  return f.format(ts);
}
function rel(ts) {
  const rtf = (rtfValue ??= new Intl.RelativeTimeFormat(D.intl, { numeric: "auto" }));
  const d = ts - Date.now();
  const a = Math.abs(d);
  if (a < 45_000) return rtf.format(Math.round(d / 1000), "second");
  if (a < 3_600_000) return rtf.format(Math.round(d / 60_000), "minute");
  if (a < 86_400_000) return rtf.format(Math.round(d / 3_600_000), "hour");
  return rtf.format(Math.round(d / 86_400_000), "day");
}
const unitCache = new Map();
function dur(ms) {
  if (ms == null || !Number.isFinite(ms)) return "";
  ms = Math.max(0, ms);
  const [v, unit, digits] = ms < 1000 ? [ms, "millisecond", 0] : ms < 60_000 ? [ms / 1000, "second", 1] : ms < 3_600_000 ? [ms / 60_000, "minute", 0] : [ms / 3_600_000, "hour", 1];
  let f = unitCache.get(unit);
  if (!f) {
    f = new Intl.NumberFormat(D.intl, { style: "unit", unit, unitDisplay: "short", maximumFractionDigits: digits });
    unitCache.set(unit, f);
  }
  return f.format(v);
}

// ---------------------------------------------------------------- DOM helpers (text is always text)
function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "style" || k === "html") throw new Error(`h(): "${k}" is not allowed`);
    if (k === "class") el.className = v;
    else if (k === "dataset") Object.assign(el.dataset, v);
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  return append(el, children);
}
function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false || c === "") continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}
/** replaceChildren() that skips null/false and flattens arrays. */
const set = (el, ...children) => {
  el.replaceChildren();
  return append(el, children);
};
function icon(name, cls = "icon") {
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", cls);
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const use = document.createElementNS(NS, "use");
  use.setAttribute("href", `#i-${name}`);
  svg.append(use);
  return svg;
}
/** Only https URLs from API responses become links or images. */
const safeUrl = (u) => (typeof u === "string" && /^https:\/\//i.test(u) ? u : null);
/** A link to GitHub that opens in a new tab (the dashboard stays open). */
function ext(href, ...children) {
  const url = safeUrl(href);
  return url ? h("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, ...children) : h("span", {}, ...children);
}
const relSpan = (ts) => h("span", { class: "rel", dataset: { ts: String(ts) } }, rel(ts));
setInterval(() => {
  for (const el of document.querySelectorAll(".rel[data-ts]")) el.textContent = rel(Number(el.dataset.ts));
}, 15_000);

function toast(content, ms = 5000) {
  const el = $("#toast");
  set(el, content);
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.replaceChildren(), ms);
}
function notice(kind, ...content) {
  $("#notice").append(h("div", { class: `notice notice-${kind}`, role: kind === "err" ? "alert" : null }, icon("alert"), h("div", {}, ...content)));
}

// ---------------------------------------------------------------- messages from the Worker (Japanese) → this language
const JA = MESSAGES.ja;
const SERVER = new Map([
  ["ログインしてください", "signInRequired"],
  ["ログインの有効期限が切れました。もう一度ログインしてください", "sessionExpired"],
  ["GitHub App がまだ設定されていません (/setup)", "appNotConfigured"],
  ["このリポジトリにアクセスできません", "noRepoAccess"],
  ["リポジトリが見つかりません (アプリがインストールされているか確認してください)", "repoNotFound"],
  ["スケジュールが見つかりません", "scheduleNotFound"],
  ["デフォルトブランチが不明です。再同期してください", "defaultBranchUnknown"],
  ["デフォルトブランチが不明です (再同期してください)", "defaultBranchUnknown"],
  ["インストールが一時停止中のためスキップしました", "skipSuspended"],
  ["リポジトリがアーカイブされているためスキップしました", "skipArchived"],
  ["実行予定時刻を1時間以上過ぎていたためスキップしました", "skipLate"],
]);
const SERVER_PREFIX = [
  ["このスケジュールにはエラーがあります: ", "scheduleHasError"],
  ["リポジトリにアクセスできません: ", "repoAccessFailed"],
];
function serverText(msg) {
  if (typeof msg !== "string" || D.lang === "ja") return msg;
  const key = SERVER.get(msg);
  if (key) return S.server[key];
  for (const [prefix, k] of SERVER_PREFIX) if (msg.startsWith(prefix)) return fill(S.server[k], { error: msg.slice(prefix.length) });
  if (msg === JA.noWorkflowDispatch) return MSG.noWorkflowDispatch;
  return msg;
}
/** The Worker stores parse errors in Japanese; parse the line again here to show them in this language. */
function scheduleError(s) {
  if (!s.error || D.lang === "ja") return s.error;
  if (s.error === JA.noWorkflowDispatch) return MSG.noWorkflowDispatch;
  const again = parseSpec(s.raw || "", s.line, Date.now(), MSG);
  return again.error || serverText(s.error);
}

// ---------------------------------------------------------------- theme (system → light → dark)
const THEMES = ["system", "light", "dark"];
function applyTheme(pref) {
  if (pref === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", pref);
  root.setAttribute("data-theme-pref", pref);
  const btn = $("#theme-btn");
  if (btn) {
    btn.setAttribute("aria-label", D.theme[pref]);
    btn.title = D.theme[pref];
  }
  for (const m of document.querySelectorAll('meta[name="theme-color"]')) {
    const scheme = (m.getAttribute("media") || "").includes("dark") ? "dark" : "light";
    m.setAttribute("content", D.themeColors[pref === "system" ? scheme : pref]);
  }
}
function setupTheme() {
  const saved = local.get(D.themeKey);
  applyTheme(THEMES.includes(saved) ? saved : "system");
  $("#theme-btn")?.addEventListener("click", () => {
    const cur = root.getAttribute("data-theme-pref") || "system";
    const next = THEMES[(THEMES.indexOf(cur) + 1) % THEMES.length];
    if (next === "system") local.del(D.themeKey);
    else local.set(D.themeKey, next);
    applyTheme(next);
  });
}

// ---------------------------------------------------------------- language menu
function setupLanguages() {
  const menu = $(".lang-menu");
  if (menu) {
    document.addEventListener("click", (e) => {
      if (menu.open && !menu.contains(e.target)) menu.open = false;
    });
    menu.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && menu.open) {
        menu.open = false;
        menu.querySelector("summary").focus();
      }
    });
    menu.addEventListener("focusout", (e) => {
      if (menu.open && e.relatedTarget && !menu.contains(e.relatedTarget)) menu.open = false;
    });
  }
  for (const a of document.querySelectorAll("a[data-lang]")) {
    a.addEventListener("click", () => {
      // Remember the choice: the root page sends people to their language.
      local.set(D.langKey, a.dataset.lang);
      if (/^#[\w-]+$/.test(location.hash)) a.hash = location.hash;
    });
  }
}

// ---------------------------------------------------------------- copy buttons
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
function setupCopy() {
  for (const btn of document.querySelectorAll("[data-copy]")) {
    const label = btn.querySelector("span");
    btn.addEventListener("click", async () => {
      const ok = await copyText(document.getElementById(btn.dataset.copy)?.textContent ?? "");
      label.textContent = ok ? S.copied : S.copyFailed;
      clearTimeout(btn._t);
      btn._t = setTimeout(() => (label.textContent = S.copy), 1600);
    });
  }
}

// ---------------------------------------------------------------- auth & API
const state = { token: null, user: null, data: null, error: null, loading: false, showAll: false, polls: 0, pollTimer: 0 };

function loadAuth() {
  try {
    const a = JSON.parse(local.get(AUTH_KEY) || "null");
    if (a?.token && (!a.expiresAt || a.expiresAt > Date.now() + 60_000)) return a.token;
    if (a?.token) local.set(EXPIRED_KEY, "1");
  } catch {
    /* ignore a broken value */
  }
  local.del(AUTH_KEY);
  return null;
}
function saveAuth(token, expiresIn) {
  local.set(AUTH_KEY, JSON.stringify({ token, expiresAt: expiresIn ? Date.now() + Number(expiresIn) * 1000 : null }));
  local.del(EXPIRED_KEY);
  session.del(USER_KEY);
}
function clearAuth(expired) {
  local.del(AUTH_KEY);
  session.del(USER_KEY);
  if (expired) local.set(EXPIRED_KEY, "1");
  state.token = null;
  state.user = null;
  state.data = null;
}

async function api(path, init = {}) {
  const headers = { ...(init.headers || {}) };
  if (state.token) headers.authorization = `Bearer ${state.token}`;
  let res;
  try {
    res = await fetch(API_BASE + path, { ...init, headers });
  } catch {
    throw new Error(fill(S.cannotConnect, { url: API_BASE }));
  }
  const body = await res.json().catch(() => ({}));
  if (res.status === 401 && state.token) {
    clearAuth(true);
    renderAll();
    showExpired();
  }
  if (!res.ok) throw Object.assign(new Error(serverText(body.error) || `HTTP ${res.status}`), { status: res.status });
  return body;
}

async function loadUser() {
  try {
    const cached = JSON.parse(session.get(USER_KEY) || "null");
    if (cached?.login) return (state.user = cached);
  } catch {
    /* refetch */
  }
  try {
    const res = await fetch("https://api.github.com/user", { headers: { authorization: `Bearer ${state.token}`, accept: "application/vnd.github+json" } });
    if (!res.ok) return; // the Worker API decides whether the sign-in is still valid
    const u = await res.json();
    state.user = { login: String(u.login || ""), avatar_url: safeUrl(u.avatar_url), html_url: safeUrl(u.html_url) };
    session.set(USER_KEY, JSON.stringify(state.user));
  } catch {
    /* the page works without the avatar */
  }
}

async function logout() {
  const token = state.token;
  clearAuth(false);
  renderAll();
  $("#account a, #account button")?.focus();
  if (token) fetch(`${API_BASE}/auth/logout`, { method: "POST", headers: { authorization: `Bearer ${token}` } }).catch(() => {});
  toast(S.signedOut);
}
function showExpired() {
  if ($("#notice [data-expired]")) return;
  notice("warn", h("span", { "data-expired": "" }, S.expired, " "), h("a", { href: loginUrl() }, S.signInAgain));
}

// ---------------------------------------------------------------- header account area
let signedOutAccount = [];
function renderAccount() {
  const el = $("#account");
  if (!state.token) {
    set(el, signedOutAccount.map((n) => n.cloneNode(true)));
    for (const a of el.querySelectorAll("a")) a.href = loginUrl();
    return;
  }
  const u = state.user;
  const avatar = u?.avatar_url ? `${u.avatar_url}${u.avatar_url.includes("?") ? "&" : "?"}s=64` : null;
  set(
    el,
    u?.login
      ? h(
          u.html_url ? "a" : "span",
          { class: "avatar-link", href: u.html_url, "aria-label": u.html_url ? fill(S.account, { login: u.login }) : null },
          avatar ? h("img", { src: avatar, alt: "", width: "32", height: "32", decoding: "async" }) : null,
          h("span", { class: "login" }, u.login),
        )
      : h("span", { class: "muted" }, S.signedIn),
    h("button", { class: "btn btn-ghost icon-btn", type: "button", "aria-label": S.signOut, title: S.signOut, onclick: logout }, icon("logout")),
  );
}

// ---------------------------------------------------------------- dashboard
function statusBadge(status) {
  if (status === 200 || status === 204) return h("span", { class: "badge badge-ok" }, S.ok);
  if (status === -1) return h("span", { class: "badge badge-warn" }, S.skipped);
  if (status == null) return h("span", { class: "badge" }, "—");
  return h("span", { class: "badge badge-err" }, status ? `${S.failed} ${status}` : S.failed);
}
function chips(s) {
  const list = [];
  if (s.ref) list.push(h("span", { class: "chip" }, `ref=${s.ref}`));
  for (const [k, v] of Object.entries(s.inputs || {})) list.push(h("span", { class: "chip" }, `${k}=${v}`));
  return list.length ? h("span", { class: "chips" }, list) : null;
}
const fileName = (s) => String(s.workflow_path || "").split("/").pop();

function nextCell(s) {
  if (s.error) return h("span", { class: "muted" }, "—");
  if (!s.next_run_at) return h("span", { class: "muted" }, S.noUpcoming);
  let upcoming = [];
  try {
    upcoming = nextRuns(s.cron, s.timezone, 5, s.next_run_at);
  } catch {
    /* none */
  }
  return [
    h("span", { class: "when" }, fmt(s.next_run_at, s.timezone)),
    h("span", { class: "sub" }, relSpan(s.next_run_at), s.timezone !== localTz() ? ` · ${fill(S.yourTime, { time: fmt(s.next_run_at) })}` : ""),
    upcoming.length ? h("details", { class: "history" }, h("summary", {}, S.laterRuns), h("ol", {}, upcoming.map((t) => h("li", {}, fmt(t, s.timezone))))) : null,
  ];
}
function historyDetails(s) {
  if (!s.runs?.length) return null;
  return h(
    "details",
    { class: "history" },
    h("summary", {}, fill(S.history, { n: num(s.runs.length) })),
    h(
      "ol",
      {},
      s.runs.map((r) =>
        h(
          "li",
          {},
          statusBadge(r.status),
          " ",
          fmt(r.scheduled_at, s.timezone),
          r.trigger === "manual" ? ` · ${S.manual}` : "",
          r.status !== -1 && r.trigger !== "manual" && r.dispatched_at ? ` · ${fill(S.late, { d: dur(r.dispatched_at - r.scheduled_at) })}` : "",
          safeUrl(r.run_url) ? [" · ", ext(r.run_url, S.log)] : "",
          r.error && r.status !== 200 && r.status !== 204 ? h("span", { class: "lasterr" }, serverText(r.error)) : null,
        ),
      ),
    ),
  );
}
function lastCell(s) {
  // last_* tracks scheduled runs only; manual runs are in the history.
  if (!s.last_run_at) return [h("span", { class: "muted" }, s.runs?.length ? S.noScheduledRunYet : S.notRunYet), historyDetails(s)];
  const delay = s.last_dispatched_at != null ? s.last_dispatched_at - s.last_run_at : null;
  return [
    h("span", { class: "when" }, statusBadge(s.last_status), fmt(s.last_run_at, s.timezone)),
    h(
      "span",
      { class: "sub" },
      relSpan(s.last_run_at),
      delay != null && s.last_status !== -1 ? ` · ${fill(S.late, { d: dur(delay) })}` : "",
      safeUrl(s.last_run_url) ? [" · ", ext(s.last_run_url, S.runLog)] : "",
    ),
    s.last_error ? h("span", { class: "lasterr" }, serverText(s.last_error)) : null,
    historyDetails(s),
  ];
}

async function runNow(repo, s, btn) {
  if (!confirm(fill(S.confirmRun, { file: fileName(s), repo: repo.full_name }))) return;
  btn.disabled = true;
  try {
    const r = await api(`/api/schedules/${encodeURIComponent(s.id)}/dispatch`, { method: "POST" });
    toast([S.started, safeUrl(r.run_url) ? [" ", ext(r.run_url, S.openLog)] : ""], 8000);
    setTimeout(loadInstallations, 1500);
  } catch (e) {
    toast(fill(S.runFailed, { error: e.message }), 8000);
  } finally {
    btn.disabled = false;
  }
}
async function resync(repo, btn) {
  btn.disabled = true;
  set(btn, h("span", { class: "spinner", "aria-hidden": "true" }), h("span", {}, S.syncing));
  try {
    const r = await api(`/api/repositories/${encodeURIComponent(repo.id)}/sync`, { method: "POST" });
    toast(r.ok ? fill(S.resynced, { repo: repo.full_name }) : fill(S.resyncFailed, { error: serverText(r.error) || S.unknownError }));
  } catch (e) {
    toast(fill(S.resyncFailed, { error: e.message }), 8000);
  }
  await loadInstallations();
}

function scheduleRows(repo, s) {
  const file = fileName(s);
  const err = scheduleError(s);
  const why = !repo.can_dispatch ? S.noWrite : err ? S.fixFirst : S.runNowTitle;
  const btn = h("button", { class: "btn btn-ghost btn-sm", type: "button", disabled: !!err || !repo.can_dispatch, title: why }, icon("play"), h("span", {}, S.runNow));
  btn.addEventListener("click", () => runNow(repo, s, btn));
  const rows = [
    h(
      "tr",
      {},
      h(
        "td",
        { "data-label": S.colWorkflow },
        ext(s.actions_url, h("span", { class: "wf-name" }, s.workflow_name || file)),
        h("span", { class: "sub" }, ext(s.file_url, `${file}:${s.line}`)),
      ),
      h(
        "td",
        { "data-label": S.colSchedule },
        h("span", { class: "cron" }, s.cron),
        " ",
        h("span", { class: "badge" }, s.timezone),
        err ? null : h("span", { class: "desc" }, describe(s.cron, D.lang)),
        chips(s),
      ),
      h("td", { "data-label": S.colNext }, nextCell(s)),
      h("td", { "data-label": S.colLast }, lastCell(s)),
      h("td", { class: "cell-actions" }, btn),
    ),
  ];
  if (err) rows.push(h("tr", { class: "err-row" }, h("td", { colspan: "5" }, h("div", { class: "errbox" }, icon("alert"), h("span", {}, err)))));
  return rows;
}
function syncStatus(repo) {
  const sy = repo.sync || {};
  if (sy.error) return h("span", { class: "badge badge-err" }, S.syncError);
  if (sy.pending) return h("span", { class: "badge badge-accent" }, h("span", { class: "spinner", "aria-hidden": "true" }), S.syncPending);
  if (sy.synced_at) return h("span", {}, tpl(S.synced, { time: relSpan(sy.synced_at) }), sy.synced_sha ? ` · ${String(sy.synced_sha).slice(0, 7)}` : "");
  return null;
}
function repoCard(repo) {
  const btn = h("button", { class: "btn btn-ghost btn-sm", type: "button", title: S.resyncTitle }, icon("refresh"), h("span", {}, S.resync));
  btn.addEventListener("click", () => resync(repo, btn));
  return h(
    "article",
    { class: "card repo", "aria-label": repo.full_name },
    h(
      "div",
      { class: "repo-head" },
      ext(repo.html_url, h("span", { class: "repo-name" }, repo.full_name)),
      repo.private ? h("span", { class: "badge" }, S.private) : null,
      repo.archived ? h("span", { class: "badge badge-warn" }, S.archived) : null,
      repo.default_branch ? h("span", { class: "badge", title: S.branchTitle }, repo.default_branch) : null,
      h("div", { class: "sync" }, syncStatus(repo), btn),
    ),
    repo.sync?.error ? h("div", { class: "repo-empty" }, h("div", { class: "errbox" }, icon("alert"), h("span", {}, serverText(repo.sync.error)))) : null,
    repo.schedules.length
      ? h(
          "div",
          { class: "table-scroll" },
          h(
            "table",
            { class: "sched" },
            h(
              "thead",
              {},
              h(
                "tr",
                {},
                [S.colWorkflow, S.colSchedule, S.colNext, S.colLast].map((t) => h("th", { scope: "col" }, t)),
                h("th", { scope: "col" }, h("span", { class: "vh" }, S.colActions)),
              ),
            ),
            h("tbody", {}, repo.schedules.map((s) => scheduleRows(repo, s))),
          ),
        )
      : h("div", { class: "repo-empty" }, repo.sync?.pending ? S.readingWorkflows : S.noCronRepo),
  );
}
const stat = (value, label, cls) => h("div", { class: "card stat" }, h("b", { class: cls }, value), h("span", {}, label));
function renderSummary(insts) {
  const all = insts.flatMap((i) => i.repositories.flatMap((r) => r.schedules.map((s) => ({ ...s, repo: r.full_name }))));
  const active = all.filter((s) => !s.error && s.next_run_at);
  const errors = all.filter((s) => s.error).length;
  const soon = [...active].sort((a, b) => a.next_run_at - b.next_run_at)[0];
  const recent = all.flatMap((s) => (s.runs || []).filter((r) => r.trigger === "cron" && r.status !== -1 && r.dispatched_at).map((r) => Math.max(0, r.dispatched_at - r.scheduled_at)));
  const avg = recent.length ? recent.reduce((a, b) => a + b, 0) / recent.length : null;
  set(
    $("#summary"),
    stat(num(active.length), S.activeSchedules),
    errors ? stat(num(errors), S.errorSchedules, "err") : null,
    soon ? stat(relSpan(soon.next_run_at), fill(S.nextUp, { name: `${soon.repo} / ${soon.workflow_name || fileName(soon)}` })) : null,
    avg != null ? stat(dur(avg), plural(S.avgDelay, recent.length)) : null,
  );
}
function renderInstallations() {
  root.classList.toggle("authed", !!state.token);
  if (!state.token) return;
  const box = $("#installations");
  if (state.loading && !state.data) {
    set(box, h("p", { class: "muted" }, h("span", { class: "spinner", "aria-hidden": "true" }), " ", S.loading));
    return;
  }
  if (state.error && !state.data) {
    set(box, h("div", { class: "notice notice-err", role: "alert" }, icon("alert"), h("div", {}, state.error)));
    return;
  }
  const insts = state.data?.installations || [];
  renderSummary(insts);
  if (!insts.length) {
    set(box, h("div", { class: "notice" }, icon("github"), h("div", {}, S.noInstall, " ", h("a", { href: D.installUrl }, S.install))));
    return;
  }
  set(
    box,
    insts.map((inst) => {
      const repos = inst.repositories || [];
      const visible = repos.filter((r) => state.showAll || r.schedules.length || r.sync?.error || (!r.sync?.tracked && r.sync?.pending));
      const hidden = repos.length - visible.length;
      const avatar = safeUrl(inst.account?.avatar_url);
      return h(
        "section",
        { class: "inst", "aria-label": inst.account?.login || null },
        h(
          "div",
          { class: "inst-head" },
          avatar ? h("img", { src: `${avatar}${avatar.includes("?") ? "&" : "?"}s=56`, alt: "", width: "28", height: "28", decoding: "async" }) : null,
          h("h3", {}, inst.account?.login || ""),
          h("span", { class: "muted" }, `${inst.repository_selection === "all" ? S.allRepos : S.selectedRepos} · ${plural(S.repoCount, repos.length)}`),
          inst.suspended ? h("span", { class: "badge badge-err" }, S.suspended) : null,
          safeUrl(inst.settings_url) ? ext(inst.settings_url, S.installSettings) : null,
        ),
        visible.map(repoCard),
        visible.length ? null : h("div", { class: "card repo" }, h("div", { class: "repo-empty" }, S.noCronYet)),
        hidden && !state.showAll ? h("p", { class: "muted dash-note" }, plural(S.hiddenRepos, hidden)) : null,
      );
    }),
    insts.some((i) => i.partial) ? h("p", { class: "muted dash-note" }, S.partial) : null,
  );
}
function renderAll() {
  renderAccount();
  renderInstallations();
}

async function loadInstallations() {
  if (!state.token) return;
  state.loading = true;
  renderInstallations();
  try {
    state.data = await api("/api/installations");
    state.error = null;
  } catch (e) {
    state.error = e.message;
  }
  state.loading = false;
  renderAll();
  clearTimeout(state.pollTimer);
  const pending = state.data?.installations?.some((i) => i.repositories.some((r) => r.sync?.pending));
  if (pending && state.polls < 12) {
    state.polls++;
    state.pollTimer = setTimeout(loadInstallations, 5000);
  } else if (!pending) {
    state.polls = 0;
  }
}

// ---------------------------------------------------------------- cron checker (also a WebMCP tool)
const yamlKey = (k) => (/^[A-Za-z_][A-Za-z0-9_-]*$/.test(k) ? k : JSON.stringify(k));
function snippetLines(spec) {
  const names = Object.keys(spec.inputs || {});
  return [
    "on:",
    `  #cf-cron: ${spec.raw}`,
    "  workflow_dispatch:",
    ...(names.length ? ["    inputs:", ...names.flatMap((k) => [`      ${yamlKey(k)}:`, "        type: string"])] : []),
  ];
}
/** Same highlighting as the build: the #cf-cron comment, keys and values. */
function yamlNodes(lines) {
  const out = [];
  lines.forEach((l, i) => {
    if (i) out.push("\n");
    const c = /^(\s*)(#.*)$/.exec(l);
    const kv = /^(\s*)(- )?([\w-]+|"[^"]*")(:)(.*)$/.exec(l);
    if (c) out.push(c[1], h("span", { class: "hl" }, c[2]));
    else if (kv) out.push(kv[1], kv[2] || "", h("span", { class: "tk" }, kv[3]), kv[4], kv[5] ? h("span", { class: "tv" }, kv[5]) : "");
    else out.push(l);
  });
  return out;
}
function checkSpec(text) {
  const raw = String(text || "").replace(/^\s*#\s*cf-cron\s*:/i, "").trim();
  const spec = parseSpec(raw, 1, Date.now(), MSG);
  let runs = [];
  if (!spec.error) {
    try {
      runs = nextRuns(spec.cron, spec.timezone, 8, Date.now());
    } catch {
      /* no runs */
    }
  }
  return { spec, runs };
}
function setupChecker() {
  const form = $("#checker-form");
  const input = $("#spec");
  const status = $("#checker-status");
  const runsEl = $("#runs");
  const snippet = $("#checker-snippet code");
  const live = $("#checker-live");
  let liveTimer = 0;
  const say = (text, now) => {
    clearTimeout(liveTimer);
    const go = () => (live.textContent = text);
    if (now) go();
    else liveTimer = setTimeout(go, 900);
  };
  const placeholder = () => Array.from({ length: 8 }, () => h("li", { class: "run" }, h("b", {}, "—"), h("span", {}, " ")));

  let rendered = false;
  const render = (announce, now) => {
    rendered = true;
    const { spec, runs } = checkSpec(input.value);
    input.setAttribute("aria-invalid", spec.error ? "true" : "false");
    if (spec.error) {
      set(status, h("span", { class: "badge badge-err" }, S.error), h("span", { class: "err-text" }, spec.error));
      set(runsEl, placeholder());
      if (announce) say(`${S.error}: ${spec.error}`, now);
      return { spec, runs };
    }
    const text = describe(spec.cron, D.lang);
    set(status, h("span", { class: "badge badge-ok" }, S.valid), h("span", {}, text), h("span", { class: "badge" }, spec.timezone), chips(spec));
    set(
      runsEl,
      runs.length
        ? runs.map((t) =>
            h("li", { class: "run" }, h("b", {}, fmt(t, spec.timezone, true)), spec.timezone !== localTz() ? h("span", {}, fill(S.yourTime, { time: fmt(t) })) : h("span", { class: "rel", dataset: { ts: String(t) } }, rel(t))),
          )
        : placeholder(),
    );
    set(snippet, yamlNodes(snippetLines(spec)));
    if (announce) say(`${S.valid}: ${text} (${spec.timezone})`, now);
    return { spec, runs };
  };

  input.addEventListener("input", () => render(true, false));
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const { spec, runs } = render(true, true);
    // WebMCP: an agent called the check_cf_cron tool declared on this form.
    if (e.agentInvoked && typeof e.respondWith === "function") {
      const en = messagesFor("en");
      const again = spec.error ? parseSpec(spec.raw, 1, Date.now(), en) : spec;
      e.respondWith(
        Promise.resolve(
          JSON.stringify(
            again.error
              ? { valid: false, error: again.error }
              : {
                  valid: true,
                  line: `#cf-cron: ${spec.raw}`,
                  cron: spec.cron,
                  description: describe(spec.cron, "en"),
                  timezone: spec.timezone,
                  ref: spec.ref || "default branch",
                  inputs: spec.inputs || {},
                  next_runs_utc: runs.map((t) => new Date(t).toISOString()),
                  note: "The workflow also needs a workflow_dispatch: trigger. gha-cron reads #cf-cron lines from workflow files on the default branch.",
                },
          ),
        ),
      );
    }
  });
  // The next runs depend on the clock and this browser's time zone, so they can only be worked out here.
  // That waits until the checker is near the screen or in use, which keeps the first load light on phones.
  const first = () => rendered || render(false);
  input.addEventListener("focus", first, { once: true });
  if (!("IntersectionObserver" in window)) return void first();
  const io = new IntersectionObserver(
    (entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io.disconnect();
      first();
    },
    { rootMargin: "300px 0px" },
  );
  io.observe(form);
}

// ---------------------------------------------------------------- PWA
function setupPwa() {
  if ("serviceWorker" in navigator && window.isSecureContext) {
    addEventListener("load", () => navigator.serviceWorker.register(`${D.depth}sw.js`).catch(() => {}));
  }
  const btn = $("#install-app");
  let deferred = null;
  addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferred = e;
    btn.hidden = false;
  });
  btn?.addEventListener("click", async () => {
    if (!deferred) return;
    deferred.prompt();
    await deferred.userChoice.catch(() => null);
    deferred = null;
    btn.hidden = true;
  });
  addEventListener("appinstalled", () => (btn.hidden = true));
}

// ---------------------------------------------------------------- sections below the first screen
// They start with content-visibility:auto (class "defer"), so the first layout covers only the first screen. After
// load they are rendered one per idle period, so no single task gets long and anchors, find-in-page and
// tools that read the layout see the finished page.
function renderDeferred() {
  const rest = [...document.querySelectorAll(".defer")];
  const idle = (cb) => (window.requestIdleCallback ? requestIdleCallback(cb, { timeout: 500 }) : setTimeout(cb, 50));
  const next = () => {
    rest.shift()?.classList.remove("defer");
    if (rest.length) idle(next);
  };
  const start = () => idle(next);
  if (document.readyState === "complete") start();
  else addEventListener("load", start, { once: true });
}

// ---------------------------------------------------------------- boot
async function main() {
  signedOutAccount = [...$("#account").childNodes].map((n) => n.cloneNode(true));
  // Sign-in and install redirects come back as #access_token=…&expires_in=… (a fragment is never sent to a server).
  if (location.hash.includes("=")) {
    const p = new URLSearchParams(location.hash.slice(1));
    if (p.get("access_token")) saveAuth(p.get("access_token"), p.get("expires_in"));
    history.replaceState(null, "", location.pathname + location.search);
    if (p.get("error")) notice("err", fill(S.loginFailed, { error: p.get("error") }));
    if (p.get("setup_action") === "install") toast(S.installed, 8000);
  }
  state.token = loadAuth();
  if (isLocalPage) for (const a of document.querySelectorAll('a[href*="/auth/login"]')) a.href = loginUrl();

  setupTheme();
  setupLanguages();
  setupCopy();
  setupChecker();
  setupPwa();
  renderDeferred();
  $("#show-all").addEventListener("change", (e) => {
    state.showAll = e.target.checked;
    renderInstallations();
  });
  $("#reload").addEventListener("click", () => loadInstallations());

  if (!state.token && local.get(EXPIRED_KEY)) showExpired();
  renderAll();
  if (state.token) await Promise.all([loadUser().then(renderAccount), loadInstallations()]);
}

main();
