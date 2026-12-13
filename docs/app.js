// gha-cron site runtime (copied to docs/app.js by site/build.mjs, which also versions the import).
// No innerHTML and no style attributes: every text goes through the DOM as text (CSP + XSS safety).
import { MESSAGES, describe, describeIn, messagesFor, nextRuns, parseSpec } from "./vendor/cf-cron.js?v=c800d8ba58";

const D = JSON.parse(document.getElementById("page-data").textContent);
const S = D.strings;
const MSG = messagesFor(D.lang);
const root = document.documentElement;
const $ = (sel) => document.querySelector(sel);
const NS = "http://www.w3.org/2000/svg";

const AUTH_KEY = "gha-cron:auth";
const USER_KEY = "gha-cron:user";
const EXPIRED_KEY = "gha-cron:expired";
const LOGIN_KEY = "gha-cron:login-started";
const LOGIN_MAX_AGE = 30 * 60_000;
const REVOKE_URL = "https://github.com/settings/apps/authorizations";
// Inside a frame (another site embedding this page) the sign-in is not used at all.
const framed = (() => {
  try {
    return window.top !== window.self;
  } catch {
    return true;
  }
})();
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
/** What a cron expression means, in this language; patterns it cannot word fall back to English (marked lang="en"). */
function described(cron, props = {}) {
  let text = null;
  try {
    text = describeIn(cron, D.lang);
  } catch {
    /* fall back */
  }
  return text ? h("span", props, text) : h("span", { ...props, lang: "en" }, describe(cron, "en"));
}
/**
 * The time zone as the line writes it. Engines give some zones another name ("Asia/Ho_Chi_Minh" → "Asia/Saigon",
 * "Asia/Kolkata" → "Asia/Calcutta"): the written name is shown then. Only a difference in case is corrected.
 * Same function in build.mjs.
 */
function tzName(spec) {
  const m = [...String(spec.raw || "").matchAll(/(?:^|\s)(?:timezone|tz)=(["']?)([^\s"']+)\1(?=\s|$)/gi)].pop();
  return m && m[2].toLowerCase() !== String(spec.timezone).toLowerCase() ? m[2] : spec.timezone;
}
/** Only https URLs from API responses become links or images. */
const safeUrl = (u) => (typeof u === "string" && /^https:\/\//i.test(u) ? u : null);
/** A link to GitHub that opens in a new tab (the dashboard stays open). */
function ext(href, ...children) {
  const url = safeUrl(href);
  return url ? h("a", { href: url, target: "_blank", rel: "noopener noreferrer" }, ...children) : h("span", {}, ...children);
}
/** Marks a control so it keeps the focus (and a <details> its open state) when the dashboard is drawn again. */
function keyed(el, key) {
  el.dataset.key = key;
  return el;
}
const relSpan = (ts) => h("span", { class: "rel", dataset: { ts: String(ts) } }, rel(ts));
setInterval(() => {
  for (const el of document.querySelectorAll(".rel[data-ts]")) el.textContent = rel(Number(el.dataset.ts));
}, 15_000);

/** A short message in the status area. It stays while the pointer or the focus is on it (it can hold a link). */
function toast(content, ms = 5000) {
  const el = $("#toast");
  set(el, content);
  toast.ms = ms;
  toast.arm();
}
toast.arm = () => {
  const el = $("#toast");
  clearTimeout(toast.t);
  if (el.matches(":hover") || el.contains(document.activeElement)) return;
  toast.t = setTimeout(() => el.replaceChildren(), toast.ms);
};
function setupToast() {
  const el = $("#toast");
  el.addEventListener("mouseenter", () => clearTimeout(toast.t));
  el.addEventListener("focusin", () => clearTimeout(toast.t));
  el.addEventListener("mouseleave", () => el.childNodes.length && toast.arm());
  el.addEventListener("focusout", (e) => !el.contains(e.relatedTarget) && el.childNodes.length && toast.arm());
}
/** A message at the top of the page. Errors (and `alert`) are announced at once. */
function notice(kind, content, alert = kind === "err") {
  const el = h("div", { class: `notice notice-${kind}`, role: alert ? "alert" : null }, icon("alert"), h("div", {}, content));
  $("#notice").append(el);
  return el;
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
  ["処理が多すぎるため途中で止めました。少し待ってから再読み込みしてください", "busy"],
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
/** Sets an attribute only if it changes (a write to <html> makes the browser check the styles of the whole page). */
const attr = (el, name, value) => el.getAttribute(name) !== value && el.setAttribute(name, value);
function applyTheme(pref) {
  if (pref === "system") root.removeAttribute("data-theme");
  else attr(root, "data-theme", pref);
  attr(root, "data-theme-pref", pref);
  const btn = $("#theme-btn");
  if (btn) {
    attr(btn, "aria-label", D.theme[pref]);
    attr(btn, "title", D.theme[pref]);
  }
  for (const m of document.querySelectorAll('meta[name="theme-color"]')) {
    const scheme = (m.getAttribute("media") || "").includes("dark") ? "dark" : "light";
    attr(m, "content", D.themeColors[pref === "system" ? scheme : pref]);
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
      toast(label.textContent, 2000); // the status area announces it
      clearTimeout(btn._t);
      btn._t = setTimeout(() => (label.textContent = S.copy), 1600);
    });
  }
}

// ---------------------------------------------------------------- auth & API
const state = { token: null, user: null, data: null, error: null, loading: false, showAll: false, polls: 0, pollTimer: 0 };

function loadAuth() {
  if (framed) return null;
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
  // A new sign-in replaces the old one: revoke the old token at GitHub too.
  let old = null;
  try {
    old = JSON.parse(local.get(AUTH_KEY) || "null")?.token;
  } catch {
    /* none */
  }
  if (old && old !== token) revoke(old);
  local.set(AUTH_KEY, JSON.stringify({ token, expiresAt: expiresIn ? Date.now() + Number(expiresIn) * 1000 : null }));
  local.del(EXPIRED_KEY);
  session.del(USER_KEY);
}
/** Revokes a token at GitHub (through the Worker). Resolves to true when GitHub confirmed it. */
async function revoke(token) {
  try {
    const res = await fetch(`${API_BASE}/auth/logout`, { method: "POST", headers: { authorization: `Bearer ${token}` } });
    return res.ok;
  } catch {
    return false;
  }
}
// Sign-in (login CSRF): a token in the URL is used only if this browser started a sign-in or an install
// from this site in the last 30 minutes. Someone else's link with their own #access_token=… is ignored.
const authLink = (a) => a.href.startsWith(`${API_BASE}/auth/login`) || a.href.startsWith(D.appUrl);
function setupLoginMark() {
  const mark = (e) => {
    const a = e.target instanceof Element ? e.target.closest("a[href]") : null;
    if (a && authLink(a)) local.set(LOGIN_KEY, String(Date.now()));
  };
  for (const type of ["click", "auxclick", "contextmenu"]) document.addEventListener(type, mark, true);
}
function loginStartedHere() {
  const t = Number(local.get(LOGIN_KEY));
  local.del(LOGIN_KEY);
  return isLocalPage || (t > 0 && Date.now() - t < LOGIN_MAX_AGE);
}
function clearAuth(expired) {
  local.del(AUTH_KEY);
  session.del(USER_KEY);
  if (expired) local.set(EXPIRED_KEY, "1");
  state.token = null;
  state.user = null;
  state.data = null;
  drawn = "";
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
    showExpired(true);
  }
  if (!res.ok) throw Object.assign(new Error(serverText(body.error) || `HTTP ${res.status}`), { status: res.status });
  return body;
}

const userOf = (u) => ({ login: typeof u?.login === "string" ? u.login : "", avatar_url: safeUrl(u?.avatar_url), html_url: safeUrl(u?.html_url) });
async function loadUser() {
  try {
    const cached = userOf(JSON.parse(session.get(USER_KEY) || "null"));
    if (cached.login) return (state.user = cached);
  } catch {
    /* refetch */
  }
  try {
    const res = await fetch(`${D.githubApi}/user`, { headers: { authorization: `Bearer ${state.token}`, accept: "application/vnd.github+json" } });
    if (!res.ok) return; // the Worker API decides whether the sign-in is still valid
    state.user = userOf(await res.json());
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
  toast(S.signedOut);
  if (token && !(await revoke(token))) {
    notice("warn", [S.revokeFailed, " ", h("a", { href: REVOKE_URL, target: "_blank", rel: "noopener noreferrer" }, S.revokeLink)], true);
  }
}
/** "Your sign-in has expired." When it replaces what had the focus (a request failed), the link takes the focus. */
function showExpired(takeFocus) {
  if ($("#notice [data-expired]")) return;
  const a = document.activeElement;
  const lost = !a || a === document.body || !a.isConnected || (a.checkVisibility && !a.checkVisibility());
  const link = h("a", { href: loginUrl() }, S.signInAgain);
  notice("warn", [h("span", { "data-expired": "" }, S.expired, " "), link], true);
  if (takeFocus && lost) link.focus();
}

// ---------------------------------------------------------------- header account area
let signedOutAccount = [];
let accountShows = "signed-out"; // the build's sign-in button
function renderAccount() {
  const el = $("#account");
  if (!state.token) {
    if (accountShows !== "signed-out") set(el, signedOutAccount.map((n) => n.cloneNode(true)));
    accountShows = "signed-out";
    for (const a of el.querySelectorAll("a")) attr(a, "href", loginUrl());
    return;
  }
  accountShows = "signed-in";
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
    upcoming.length ? keyed(h("details", { class: "history" }, h("summary", {}, S.laterRuns), h("ol", {}, upcoming.map((t) => h("li", {}, fmt(t, s.timezone))))), `later:${s.id}`) : null,
  ];
}
function historyDetails(s) {
  if (!s.runs?.length) return null;
  return h(
    "details",
    { class: "history", dataset: { key: `hist:${s.id}` } },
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
          safeUrl(r.run_url) ? [" · ", keyed(ext(r.run_url, S.log), `log:${s.id}:${r.scheduled_at}:${r.trigger}`)] : "",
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
      safeUrl(s.last_run_url) ? [" · ", keyed(ext(s.last_run_url, S.runLog), `last:${s.id}`)] : "",
    ),
    s.last_error ? h("span", { class: "lasterr" }, serverText(s.last_error)) : null,
    historyDetails(s),
  ];
}

const busy = (btn, on) => (on ? btn.setAttribute("aria-disabled", "true") : btn.removeAttribute("aria-disabled"));
const isBusy = (btn) => btn.getAttribute("aria-disabled") === "true";
async function runNow(repo, s, btn) {
  if (isBusy(btn) || !confirm(fill(S.confirmRun, { file: fileName(s), repo: repo.full_name }))) return;
  busy(btn, true);
  try {
    const r = await api(`/api/schedules/${encodeURIComponent(s.id)}/dispatch`, { method: "POST" });
    toast([S.started, safeUrl(r.run_url) ? [" ", ext(r.run_url, S.openLog)] : ""], 8000);
    setTimeout(loadInstallations, 1500);
  } catch (e) {
    toast(fill(S.runFailed, { error: e.message }), 8000);
  } finally {
    busy(btn, false);
  }
}
async function resync(repo, btn) {
  if (isBusy(btn)) return;
  busy(btn, true);
  set(btn, h("span", { class: "spinner", "aria-hidden": "true" }), h("span", {}, S.syncing));
  try {
    const r = await api(`/api/repositories/${encodeURIComponent(repo.id)}/sync`, { method: "POST" });
    toast(r.ok ? fill(S.resynced, { repo: repo.full_name }) : fill(S.resyncFailed, { error: serverText(r.error) || S.unknownError }));
  } catch (e) {
    toast(fill(S.resyncFailed, { error: e.message }), 8000);
  }
  await loadInstallations();
  // The dashboard is drawn again only if something changed: put this button back either way.
  set(btn, icon("refresh"), h("span", {}, S.resync));
  busy(btn, false);
}

function scheduleRows(repo, s) {
  const file = fileName(s);
  const err = scheduleError(s);
  const errId = `err-${s.id}`;
  // A button that can't run says why in visible text next to it (no write access) or in the error row below.
  const why = !repo.can_dispatch ? `nowrite-${repo.id}` : err ? `${errId} fix-${s.id}` : null;
  const btn = h(
    "button",
    { class: "btn btn-ghost btn-sm", type: "button", disabled: !!why, title: why ? null : S.runNowTitle, "aria-describedby": why, dataset: { key: `run:${s.id}` } },
    icon("play"),
    h("span", {}, S.runNow),
  );
  btn.addEventListener("click", () => runNow(repo, s, btn));
  // Roles: the table stays a table for screen readers when narrow screens stack it (see build.mjs, tableRoles).
  const rows = [
    h(
      "tr",
      { role: "row" },
      h(
        "td",
        { role: "cell", "data-label": S.colWorkflow },
        keyed(ext(s.actions_url, h("span", { class: "wf-name" }, s.workflow_name || file)), `wf:${s.id}`),
        h("span", { class: "sub" }, keyed(ext(s.file_url, `${file}:${s.line}`), `file:${s.id}`)),
      ),
      h(
        "td",
        { role: "cell", "data-label": S.colSchedule },
        h("span", { class: "cron" }, s.cron),
        " ",
        h("span", { class: "badge" }, err ? s.timezone : tzName(s)),
        err ? null : described(s.cron, { class: "desc" }),
        chips(s),
      ),
      h("td", { role: "cell", "data-label": S.colNext }, nextCell(s)),
      h("td", { role: "cell", "data-label": S.colLast }, lastCell(s)),
      h("td", { role: "cell", class: "cell-actions" }, btn),
    ),
  ];
  if (err) rows.push(h("tr", { class: "err-row", role: "row" }, h("td", { role: "cell", colspan: "5" }, h("div", { class: "errbox" }, icon("alert"), h("span", { id: errId }, err), " ", h("span", { class: "vh", id: `fix-${s.id}` }, S.fixFirst)))));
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
  const btn = h("button", { class: "btn btn-ghost btn-sm", type: "button", title: S.resyncTitle, dataset: { key: `sync:${repo.id}` } }, icon("refresh"), h("span", {}, S.resync));
  btn.addEventListener("click", () => resync(repo, btn));
  return h(
    "article",
    { class: "card repo", "aria-label": repo.full_name },
    h(
      "div",
      { class: "repo-head" },
      keyed(ext(repo.html_url, h("span", { class: "repo-name" }, repo.full_name)), `repo:${repo.id}`),
      repo.private ? h("span", { class: "badge" }, S.private) : null,
      repo.archived ? h("span", { class: "badge badge-warn" }, S.archived) : null,
      repo.default_branch ? h("span", { class: "badge", title: S.branchTitle }, repo.default_branch) : null,
      h("div", { class: "sync" }, syncStatus(repo), btn),
    ),
    repo.sync?.error ? h("div", { class: "repo-empty" }, h("div", { class: "errbox" }, icon("alert"), h("span", {}, serverText(repo.sync.error)))) : null,
    !repo.can_dispatch && repo.schedules.length ? h("p", { class: "repo-note muted", id: `nowrite-${repo.id}` }, S.noWrite) : null,
    repo.schedules.length
      ? h(
          "div",
          { class: "table-scroll" },
          h(
            "table",
            { class: "sched", role: "table" },
            h(
              "thead",
              { role: "rowgroup" },
              h(
                "tr",
                { role: "row" },
                [S.colWorkflow, S.colSchedule, S.colNext, S.colLast].map((t) => h("th", { scope: "col", role: "columnheader" }, t)),
                h("th", { scope: "col", role: "columnheader" }, h("span", { class: "vh" }, S.colActions)),
              ),
            ),
            h("tbody", { role: "rowgroup" }, repo.schedules.map((s) => scheduleRows(repo, s))),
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
/** Draws the dashboard again only when its data changed, and keeps the focus and the open <details> where they were. */
let drawn = "";
function renderInstallations() {
  root.classList.toggle("authed", !!state.token);
  if (!state.token) return;
  const box = $("#installations");
  const { now, ...data } = state.data || {};
  const sig = JSON.stringify([data, state.showAll, state.loading && !state.data, state.data ? null : state.error]);
  if (sig === drawn && box.childNodes.length) return;
  drawn = sig;
  const active = document.activeElement;
  const focusKey = box.contains(active) ? active.closest("[data-key]")?.dataset.key : null;
  const open = new Set([...box.querySelectorAll("details[open][data-key]")].map((d) => d.dataset.key));
  draw(box);
  for (const d of box.querySelectorAll("details[data-key]")) if (open.has(d.dataset.key)) d.open = true;
  if (focusKey) {
    const el = [...box.querySelectorAll("[data-key]")].find((x) => x.dataset.key === focusKey);
    (el?.matches("details") ? el.querySelector("summary") : el)?.focus();
  }
}
function draw(box) {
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
          safeUrl(inst.settings_url) ? keyed(ext(inst.settings_url, S.installSettings), `inst:${inst.id ?? inst.account?.login}`) : null,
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

  // While the line has an error, the runs and the snippet of the last valid line stay where they are (the page does
  // not jump while someone types), dimmed and inert: out of the tab order and the accessibility tree.
  const valid = [$("#runs-title"), runsEl, snippet.closest(".code-block")];

  let rendered = false;
  const render = (announce, now) => {
    rendered = true;
    const { spec, runs } = checkSpec(input.value);
    input.setAttribute("aria-invalid", spec.error ? "true" : "false");
    input.setAttribute("aria-describedby", spec.error ? "checker-error checker-hint" : "checker-hint");
    for (const el of valid) {
      el.inert = !!spec.error;
      el.classList.toggle("stale", !!spec.error);
    }
    if (spec.error) {
      set(status, h("span", { class: "badge badge-err" }, S.error), h("span", { class: "err-text", id: "checker-error" }, spec.error));
      if (announce) say(`${S.error}: ${spec.error}`, now);
      return { spec, runs };
    }
    const desc = described(spec.cron);
    const text = desc.textContent;
    const tz = tzName(spec);
    set(status, h("span", { class: "badge badge-ok" }, S.valid), desc, h("span", { class: "badge" }, tz), chips(spec));
    set(
      runsEl,
      runs.length
        ? runs.map((t) =>
            h("li", { class: "run" }, h("b", {}, fmt(t, spec.timezone, true)), spec.timezone !== localTz() ? h("span", {}, fill(S.yourTime, { time: fmt(t) })) : h("span", { class: "rel", dataset: { ts: String(t) } }, rel(t))),
          )
        : placeholder(),
    );
    set(snippet, yamlNodes(snippetLines(spec)));
    if (announce) say(`${S.valid}: ${text} (${tz})`, now);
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
                  timezone: tzName(spec),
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
  // The footer item stays hidden until the browser offers installation.
  const item = $("#install-app-item");
  let deferred = null;
  addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferred = e;
    item.hidden = false;
  });
  $("#install-app")?.addEventListener("click", async () => {
    if (!deferred) return;
    deferred.prompt();
    await deferred.userChoice.catch(() => null);
    deferred = null;
    item.hidden = true;
  });
  addEventListener("appinstalled", () => (item.hidden = true));
}

// ---------------------------------------------------------------- sections below the first screen
// They start with content-visibility:auto (class "defer"), so the first layout covers only the first screen; the
// browser renders a section by itself when it comes near the screen. After load they are rendered one per idle
// period, so no single task gets long and anchors, find-in-page and tools that read the layout see the finished
// page soon. Then the page is "settled" (smooth scrolling starts).
// A link to a section that is clicked before that lays out everything first, so the jump lands on the section.
// (Opened at a #section, reloaded or from history, the head script's "nodefer" has laid out everything already.)
function renderDeferred() {
  const rest = [...document.querySelectorAll(".defer")];
  const settle = () => root.classList.add("settled");
  const flush = () => {
    for (const el of rest.splice(0)) el.classList.remove("defer");
    settle();
  };
  document.addEventListener("click", (e) => e.target instanceof Element && e.target.closest('a[href^="#"]') && rest.length && flush(), true);
  addEventListener("beforeprint", flush);
  const afterLoad = (cb) => (document.readyState === "complete" ? cb() : addEventListener("load", cb, { once: true }));
  if (root.classList.contains("nodefer")) {
    for (const el of rest.splice(0)) el.classList.remove("defer");
    return afterLoad(settle); // the browser's own jump to the #section stays instant
  }
  const idle = (cb) => (window.requestIdleCallback ? requestIdleCallback(cb, { timeout: 500 }) : setTimeout(cb, 50));
  const next = () => {
    rest.shift()?.classList.remove("defer");
    if (rest.length) idle(next);
    else settle();
  };
  afterLoad(() => idle(next));
}

// ---------------------------------------------------------------- print
// Every answer is printed: closed <details> are opened for printing and closed again afterwards.
function setupPrint() {
  let opened = [];
  addEventListener("beforeprint", () => {
    for (const d of document.querySelectorAll("details:not([open]):not(.lang-menu)")) {
      d.open = true;
      opened.push(d);
    }
  });
  addEventListener("afterprint", () => {
    for (const d of opened) d.open = false;
    opened = [];
  });
}

// ---------------------------------------------------------------- boot
/**
 * Sign-in and install redirects come back as #access_token=…&expires_in=… (a fragment is never sent to a server),
 * #error=… or #setup_action=install. Returns false if the page is about to go to another language.
 */
function readRedirect() {
  if (framed || !location.hash.includes("=")) return true;
  const p = new URLSearchParams(location.hash.slice(1));
  if (!["access_token", "error", "setup_action", "login"].some((k) => p.has(k))) return true;
  history.replaceState(null, "", location.pathname + location.search);
  let signedIn = false;
  let ignored = p.get("login") === "ignored";
  if (p.get("access_token")) {
    if (loginStartedHere()) {
      saveAuth(p.get("access_token"), p.get("expires_in"));
      signedIn = true;
    } else {
      ignored = true;
    }
  }
  const installed = p.get("setup_action") === "install" && (signedIn || !!loadAuth());
  // The root page has not gone to the visitor's language yet (see the head script): go now, without the token.
  const to = root.getAttribute("data-lang-redirect");
  if (to) {
    location.replace(to + location.search + (ignored ? "#login=ignored" : installed ? "#setup_action=install" : ""));
    return false;
  }
  if (ignored) notice("warn", [S.loginIgnored, " ", h("a", { href: loginUrl() }, S.signInAgain)]);
  // GitHub's error text is not shown: it comes from the URL, which anyone can write.
  if (p.get("error")) notice("err", /denied/i.test(p.get("error")) ? S.loginCancelled : S.loginFailed);
  if (installed) toast(S.installed, 8000);
  return true;
}

async function main() {
  signedOutAccount = [...$("#account").childNodes].map((n) => n.cloneNode(true));
  if (!readRedirect()) return;
  state.token = loadAuth();
  if (isLocalPage) for (const a of document.querySelectorAll('a[href*="/auth/login"]')) attr(a, "href", loginUrl());

  setupToast();
  setupLoginMark();
  setupTheme();
  setupLanguages();
  setupCopy();
  setupChecker();
  setupPwa();
  setupPrint();
  renderDeferred();
  $("#show-all").addEventListener("change", (e) => {
    state.showAll = e.target.checked;
    renderInstallations();
  });
  $("#reload").addEventListener("click", () => loadInstallations());

  if (!state.token && !framed && local.get(EXPIRED_KEY)) showExpired(false);
  renderAll();
  if (state.token) await Promise.all([loadUser().then(renderAccount), loadInstallations()]);
}

main();
