import { API_BASE as DEFAULT_API } from "./config.js";
import { describe, nextRuns, parseSpec } from "./vendor/cf-cron.js";

const AUTH_KEY = "gha-cron:auth";
const USER_KEY = "gha-cron:user";
const EXPIRED_KEY = "gha-cron:expired";
const LOCAL_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
const isLocalPage = ["localhost", "127.0.0.1"].includes(location.hostname);

// For local development only: ?api=http://127.0.0.1:8787 (ignored on the real site).
const API_BASE = (() => {
  const q = new URLSearchParams(location.search).get("api");
  return isLocalPage && q && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(q) ? q : DEFAULT_API;
})();

const state = { config: null, token: null, user: null, data: null, error: null, loading: false, showAll: false, polls: 0, pollTimer: 0 };
const $ = (sel) => document.querySelector(sel);

// ---------------------------------------------------------------- DOM helper (text is always escaped)
function h(tag, props, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "dataset") Object.assign(el.dataset, v);
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false || c === "") continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}
const ext = (href, ...children) => h("a", { href, target: "_blank", rel: "noopener noreferrer" }, ...children);
/** replaceChildren() that ignores null/false and flattens arrays (the DOM API would print "null"). */
function set(el, ...children) {
  el.replaceChildren(...children.flat(Infinity).filter((c) => c != null && c !== false && c !== ""));
  return el;
}

// ---------------------------------------------------------------- time formatting
const fmtCache = new Map();
function fmt(ts, tz = LOCAL_TZ, year = false) {
  const key = `${tz}|${year}`;
  let f = fmtCache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat("ja-JP", {
      timeZone: tz,
      ...(year ? { year: "numeric" } : {}),
      month: "numeric",
      day: "numeric",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
    fmtCache.set(key, f);
  }
  return f.format(ts);
}
function rel(ts) {
  const d = ts - Date.now();
  const a = Math.abs(d);
  const s =
    a < 45_000 ? `${Math.max(1, Math.round(a / 1000))}秒` : a < 3_600_000 ? `${Math.round(a / 60_000)}分` : a < 86_400_000 ? `${Math.round(a / 3_600_000)}時間` : `${Math.round(a / 86_400_000)}日`;
  return d >= 0 ? `あと${s}` : `${s}前`;
}
const relSpan = (ts, cls = "") => h("span", { class: `rel ${cls}`, dataset: { ts: String(ts) } }, rel(ts));
function delayText(ms) {
  if (ms == null || !Number.isFinite(ms)) return "";
  ms = Math.max(0, ms);
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}秒`;
  if (ms < 3_600_000) return `${Math.round(ms / 60_000)}分`;
  return `${(ms / 3_600_000).toFixed(1)}時間`;
}
setInterval(() => document.querySelectorAll(".rel[data-ts]").forEach((el) => (el.textContent = rel(Number(el.dataset.ts)))), 15_000);

// ---------------------------------------------------------------- notices
function toast(message, ms = 5000) {
  const el = $("#toast");
  set(el, message);
  el.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (el.hidden = true), ms);
}
function notice(kind, ...content) {
  $("#notice").append(h("div", { class: `notice ${kind}` }, ...content));
}

// ---------------------------------------------------------------- auth & API
function loadAuth() {
  try {
    const a = JSON.parse(localStorage.getItem(AUTH_KEY) || "null");
    if (a?.token && (!a.expiresAt || a.expiresAt > Date.now() + 60_000)) return a.token;
    if (a?.token) localStorage.setItem(EXPIRED_KEY, "1");
  } catch {
    /* ignore */
  }
  localStorage.removeItem(AUTH_KEY);
  return null;
}
function saveAuth(token, expiresIn) {
  localStorage.setItem(AUTH_KEY, JSON.stringify({ token, expiresAt: expiresIn ? Date.now() + Number(expiresIn) * 1000 : null }));
  localStorage.removeItem(EXPIRED_KEY);
  sessionStorage.removeItem(USER_KEY);
}
function clearAuth(expired) {
  localStorage.removeItem(AUTH_KEY);
  sessionStorage.removeItem(USER_KEY);
  if (expired) localStorage.setItem(EXPIRED_KEY, "1");
  state.token = null;
  state.user = null;
  state.data = null;
}
const loginUrl = () => `${API_BASE}/auth/login?return_to=${encodeURIComponent(location.origin + location.pathname)}`;
const installUrl = () => state.config?.app?.install_url || "#";

async function api(path, init = {}) {
  const headers = { ...(init.headers || {}) };
  if (state.token) headers.authorization = `Bearer ${state.token}`;
  let res;
  try {
    res = await fetch(API_BASE + path, { ...init, headers });
  } catch {
    throw new Error(`Worker (${API_BASE}) に接続できません`);
  }
  const body = await res.json().catch(() => ({}));
  if (res.status === 401 && state.token) {
    clearAuth(true);
    renderAll();
  }
  if (!res.ok) throw Object.assign(new Error(body.error || `HTTP ${res.status}`), { status: res.status, body });
  return body;
}

async function loadUser() {
  const cached = sessionStorage.getItem(USER_KEY);
  if (cached) return (state.user = JSON.parse(cached));
  try {
    const res = await fetch("https://api.github.com/user", { headers: { authorization: `Bearer ${state.token}`, accept: "application/vnd.github+json" } });
    if (!res.ok) return; // the Worker API decides whether the login is still valid
    const u = await res.json();
    state.user = { login: u.login, avatar_url: u.avatar_url, html_url: u.html_url };
    sessionStorage.setItem(USER_KEY, JSON.stringify(state.user));
  } catch {
    /* the UI still works without the avatar */
  }
}

async function logout() {
  const token = state.token;
  clearAuth(false);
  renderAll();
  if (token) fetch(`${API_BASE}/auth/logout`, { method: "POST", headers: { authorization: `Bearer ${token}` } }).catch(() => {});
  toast("ログアウトしました");
}

// ---------------------------------------------------------------- rendering: header / hero / footer
function renderAccount() {
  const el = $("#account");
  if (state.token) {
    set(el, 
      state.user ? ext(state.user.html_url, h("img", { src: state.user.avatar_url, alt: "" })) : null,
      state.user ? h("span", {}, state.user.login) : h("span", { class: "muted" }, "ログイン中"),
      h("button", { class: "btn ghost small", type: "button", onclick: logout }, "ログアウト"),
    );
  } else if (state.config?.app?.login_enabled) {
    set(el, h("a", { class: "btn small github", href: loginUrl() }, "GitHub でログイン"));
  } else {
    set(el);
  }
}

function renderHero() {
  const hero = $("#hero");
  const actions = $("#hero-actions");
  const app = state.config?.app;
  const hasSchedules = state.data?.installations?.some((i) => i.repositories.some((r) => r.schedules.length));
  hero.classList.toggle("compact", !!(state.token && hasSchedules));
  const buttons = [];
  if (app) buttons.push(h("a", { class: "btn github", href: installUrl() }, state.token ? "リポジトリを追加 / 設定" : "GitHub App をインストール"));
  if (app?.login_enabled && !state.token) buttons.push(h("a", { class: "btn ghost", href: loginUrl() }, "ログインして設定済みの cron を見る"));
  if (app) buttons.push(h("a", { class: "btn ghost", href: app.html_url, target: "_blank", rel: "noopener" }, "App のページ"));
  set(actions, ...buttons);
  $("#add-repos").href = installUrl();
}

function renderFooter() {
  const c = state.config;
  set($("#footer-status"), 
    "Worker: ",
    ext(API_BASE, API_BASE.replace(/^https?:\/\//, "")),
    c ? ` · v${c.version}` : " · 未接続",
    c?.app ? [" · App: ", ext(c.app.html_url, c.app.name)] : "",
  );
}

// ---------------------------------------------------------------- rendering: schedules
function statusBadge(status) {
  if (status === 200 || status === 204) return h("span", { class: "badge ok" }, "成功");
  if (status === -1) return h("span", { class: "badge warn" }, "スキップ");
  if (status == null) return h("span", { class: "badge" }, "—");
  return h("span", { class: "badge err" }, `失敗${status ? ` ${status}` : ""}`);
}

function chips(s) {
  const list = [];
  if (s.ref) list.push(h("span", { class: "chip" }, `ref=${s.ref}`));
  for (const [k, v] of Object.entries(s.inputs || {})) list.push(h("span", { class: "chip" }, `${k}=${v}`));
  return list.length ? h("div", { class: "chips" }, list) : null;
}

function nextCell(s) {
  if (s.error) return h("span", { class: "muted" }, "—");
  if (!s.next_run_at) return h("span", { class: "muted" }, "予定なし");
  const upcoming = (() => {
    try {
      return nextRuns(s.cron, s.timezone, 5, s.next_run_at);
    } catch {
      return [];
    }
  })();
  return [
    h("span", { class: "when" }, fmt(s.next_run_at, s.timezone)),
    h("span", { class: "sub" }, relSpan(s.next_run_at), s.timezone !== LOCAL_TZ ? ` · ローカル ${fmt(s.next_run_at)}` : ""),
    upcoming.length
      ? h("details", { class: "history" }, h("summary", {}, "その後の予定"), h("ol", {}, upcoming.map((t) => h("li", {}, fmt(t, s.timezone)))))
      : null,
  ];
}

function historyDetails(s) {
  if (!s.runs?.length) return null;
  return h(
    "details",
    { class: "history" },
    h("summary", {}, `履歴 (${s.runs.length})`),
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
          r.trigger === "manual" ? " 手動" : "",
          r.status !== -1 && r.trigger !== "manual" ? ` (遅延 ${delayText(r.dispatched_at - r.scheduled_at)})` : "",
          r.run_url ? [" ", ext(r.run_url, "ログ")] : "",
          r.error && r.status !== 200 && r.status !== 204 ? h("span", { class: "lasterr" }, r.error) : null,
        ),
      ),
    ),
  );
}

function lastCell(s) {
  // last_* only tracks cron runs; manual runs appear in the history only.
  if (!s.last_run_at) {
    return [h("span", { class: "muted" }, s.runs?.length ? "定期実行はまだです" : "まだ実行されていません"), historyDetails(s)];
  }
  const delay = s.last_dispatched_at != null ? s.last_dispatched_at - s.last_run_at : null;
  return [
    h("span", { class: "when" }, statusBadge(s.last_status), " ", fmt(s.last_run_at, s.timezone)),
    h(
      "span",
      { class: "sub" },
      relSpan(s.last_run_at),
      delay != null && s.last_status !== -1 ? ` · 遅延 ${delayText(delay)}` : "",
      s.last_run_url ? [" · ", ext(s.last_run_url, "実行ログ")] : "",
    ),
    s.last_error ? h("span", { class: "lasterr" }, s.last_error) : null,
    historyDetails(s),
  ];
}

async function runNow(repo, s, btn) {
  const file = s.workflow_path.split("/").pop();
  if (!confirm(`${repo.full_name} の ${file} を今すぐ実行しますか？`)) return;
  btn.disabled = true;
  try {
    const r = await api(`/api/schedules/${s.id}/dispatch`, { method: "POST" });
    toast(["実行しました。", r.run_url ? [" ", ext(r.run_url, "実行ログを開く")] : ""], 8000);
    setTimeout(() => loadInstallations(), 1500);
  } catch (e) {
    toast(`実行できませんでした: ${e.message}`, 8000);
  } finally {
    btn.disabled = false;
  }
}

async function resync(repo, btn) {
  btn.disabled = true;
  set(btn, h("span", { class: "spinner" }), "同期中");
  try {
    const r = await api(`/api/repositories/${repo.id}/sync`, { method: "POST" });
    toast(r.ok ? `${repo.full_name} を再同期しました` : `再同期に失敗しました: ${r.error || "不明なエラー"}`);
  } catch (e) {
    toast(`再同期に失敗しました: ${e.message}`, 8000);
  }
  await loadInstallations();
}

function scheduleRows(repo, s) {
  const file = s.workflow_path.split("/").pop();
  const btn = h("button", { class: "btn ghost small", type: "button", disabled: !!s.error || !repo.can_dispatch,
    title: !repo.can_dispatch ? "このリポジトリへの書き込み権限がありません" : s.error ? "エラーを直すと実行できます" : "今すぐ workflow_dispatch を送ります" }, "今すぐ実行");
  btn.addEventListener("click", () => runNow(repo, s, btn));
  const rows = [
    h(
      "tr",
      {},
      h("td", { "data-label": "ワークフロー" }, ext(s.actions_url, h("span", { class: "wf-name" }, s.workflow_name || file)), h("a", { class: "sub", href: s.file_url, target: "_blank", rel: "noopener noreferrer" }, `${file}:${s.line}`)),
      h("td", { "data-label": "スケジュール" }, h("span", { class: "cron" }, s.cron), " ", h("span", { class: "badge" }, s.timezone), s.error ? null : h("span", { class: "desc" }, describe(s.cron)), chips(s)),
      h("td", { "data-label": "次回" }, nextCell(s)),
      h("td", { "data-label": "前回" }, lastCell(s)),
      h("td", { class: "cell-actions" }, btn),
    ),
  ];
  if (s.error) rows.push(h("tr", { class: "err-row" }, h("td", { colspan: "5" }, h("div", { class: "errbox" }, `⚠ ${s.error}`))));
  return rows;
}

function syncStatus(repo) {
  const sy = repo.sync;
  if (sy.error) return h("span", { class: "badge err", title: sy.error }, "同期エラー");
  if (sy.pending) return h("span", { class: "badge accent" }, h("span", { class: "spinner" }), "同期待ち");
  if (sy.synced_at) return h("span", {}, "同期 ", relSpan(sy.synced_at), sy.synced_sha ? ` · ${sy.synced_sha.slice(0, 7)}` : "");
  return null;
}

function repoCard(repo) {
  const btn = h("button", { class: "btn ghost small", type: "button", title: "ワークフローを今すぐ読み直します" }, "再同期");
  btn.addEventListener("click", () => resync(repo, btn));
  return h(
    "article",
    { class: "repo" },
    h(
      "div",
      { class: "repo-head" },
      ext(repo.html_url, h("span", { class: "name" }, repo.full_name)),
      repo.private ? h("span", { class: "badge" }, "Private") : null,
      repo.archived ? h("span", { class: "badge warn" }, "Archived") : null,
      repo.default_branch ? h("span", { class: "badge", title: "対象ブランチ (デフォルトブランチ)" }, repo.default_branch) : null,
      h("div", { class: "sync" }, syncStatus(repo), btn),
    ),
    repo.sync.error ? h("div", { class: "repo-empty" }, h("div", { class: "errbox" }, repo.sync.error)) : null,
    repo.schedules.length
      ? h(
          "table",
          { class: "sched" },
          h("thead", {}, h("tr", {}, ["ワークフロー", "スケジュール", "次回", "前回", ""].map((t) => h("th", {}, t)))),
          h("tbody", {}, repo.schedules.map((s) => scheduleRows(repo, s))),
        )
      : h("div", { class: "repo-empty" }, repo.sync.pending ? "ワークフローを読み込み中…" : "#cf-cron が書かれたワークフローはありません"),
  );
}

function renderSummary(insts) {
  const all = insts.flatMap((i) => i.repositories.flatMap((r) => r.schedules.map((s) => ({ ...s, repo: r.full_name }))));
  const active = all.filter((s) => !s.error && s.next_run_at);
  const errors = all.filter((s) => s.error).length;
  const soon = active.sort((a, b) => a.next_run_at - b.next_run_at)[0];
  const recent = all.flatMap((s) => (s.runs || []).filter((r) => r.trigger === "cron" && r.status !== -1).map((r) => Math.max(0, r.dispatched_at - r.scheduled_at)));
  const avg = recent.length ? recent.reduce((a, b) => a + b, 0) / recent.length : null;
  set($("#summary"), 
    h("div", { class: "stat" }, h("b", {}, active.length), h("span", {}, "有効な cron")),
    errors ? h("div", { class: "stat" }, h("b", { style: "color:var(--err)" }, errors), h("span", {}, "エラーのある cron")) : null,
    soon ? h("div", { class: "stat" }, h("b", {}, relSpan(soon.next_run_at)), h("span", {}, `次: ${soon.repo} / ${soon.workflow_name || soon.workflow_path.split("/").pop()}`)) : null,
    avg != null ? h("div", { class: "stat" }, h("b", {}, delayText(avg)), h("span", {}, `平均遅延 (直近${recent.length}回)`)) : null,
  );
}

function renderInstallations() {
  const section = $("#schedules");
  section.hidden = !state.token;
  if (!state.token) return;
  const box = $("#installations");
  if (state.loading && !state.data) {
    set(box, h("p", { class: "muted" }, h("span", { class: "spinner" }), " 読み込み中…"));
    return;
  }
  if (state.error && !state.data) {
    set(box, h("div", { class: "notice err" }, state.error));
    return;
  }
  const insts = state.data?.installations || [];
  renderSummary(insts);
  if (!insts.length) {
    set(box, 
      h("div", { class: "notice" }, "まだ GitHub App がインストールされていません。", h("div", { class: "actions" }, h("a", { class: "btn github", href: installUrl() }, "GitHub App をインストール"))),
    );
    return;
  }
  set(box, 
    ...insts.map((inst) => {
      const visible = inst.repositories.filter((r) => state.showAll || r.schedules.length || r.sync.error || (!r.sync.tracked && r.sync.pending));
      const hidden = inst.repositories.length - visible.length;
      return h(
        "div",
        { class: "inst" },
        h(
          "div",
          { class: "inst-head" },
          inst.account.avatar_url ? h("img", { src: inst.account.avatar_url, alt: "" }) : null,
          h("h3", {}, inst.account.login),
          h("span", { class: "muted" }, `${inst.repository_selection === "all" ? "すべてのリポジトリ" : "選択したリポジトリ"} · ${inst.repositories.length} 件`),
          inst.suspended ? h("span", { class: "badge err" }, "一時停止中") : null,
          inst.settings_url ? ext(inst.settings_url, "インストール設定") : null,
        ),
        visible.map(repoCard),
        !visible.length
          ? h("div", { class: "repo" }, h("div", { class: "repo-empty" }, "#cf-cron が書かれたワークフローはまだありません。下の「使い方」を参考に追加して push してください。"))
          : null,
        hidden && !state.showAll ? h("p", { class: "muted", style: "font-size:.85rem" }, `cron の無いリポジトリ ${hidden} 件を非表示にしています`) : null,
      );
    }),
    state.data?.installations?.some((i) => i.partial) ? h("p", { class: "muted" }, "リポジトリが多いため一部のみ表示しています。") : null,
  );
}

function renderAll() {
  renderAccount();
  renderHero();
  renderInstallations();
  renderFooter();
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
  const pending = state.data?.installations?.some((i) => i.repositories.some((r) => r.sync.pending));
  if (pending && state.polls < 12) {
    state.polls++;
    state.pollTimer = setTimeout(loadInstallations, 5000);
  } else if (!pending) {
    state.polls = 0;
  }
}

// ---------------------------------------------------------------- cron checker
function setupChecker() {
  const input = $("#spec");
  const out = $("#checker-result");
  const update = () => {
    const raw = input.value.replace(/^\s*#\s*cf-cron\s*:/i, "");
    const spec = parseSpec(raw, 1);
    if (spec.error) {
      set(out, h("div", { class: "headline" }, h("span", { class: "badge err" }, "エラー"), h("span", {}, spec.error)));
      return;
    }
    const runs = nextRuns(spec.cron, spec.timezone, 8, Date.now());
    // inputs passed with inputs.<name>= must be declared, or GitHub rejects the dispatch with 422
    const inputNames = Object.keys(spec.inputs || {});
    const yamlKey = (k) => (/^[A-Za-z_][A-Za-z0-9_-]*$/.test(k) ? k : JSON.stringify(k));
    const snippet =
      `on:\n  #cf-cron: ${spec.raw}\n  workflow_dispatch:\n` +
      (inputNames.length ? `    inputs:\n${inputNames.map((k) => `      ${yamlKey(k)}:\n        type: string\n`).join("")}` : "");
    set(out, 
      h("div", { class: "headline" }, h("span", { class: "badge ok" }, "OK"), h("span", {}, describe(spec.cron)), h("span", { class: "badge" }, spec.timezone), chips(spec)),
      h(
        "ul",
        { class: "runs" },
        runs.map((t) => h("li", {}, fmt(t, spec.timezone, true), spec.timezone !== LOCAL_TZ ? h("span", { class: "sub" }, `ローカル ${fmt(t)}`) : null)),
      ),
      h("div", { class: "code-wrap", style: "margin-top:.9rem" }, h("pre", { class: "code" }, h("code", {}, snippet)), copyButton(() => snippet)),
    );
  };
  input.addEventListener("input", update);
  update();
}

function copyButton(getText) {
  const b = h("button", { class: "btn ghost small copy", type: "button" }, "コピー");
  b.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(getText());
      b.textContent = "コピーしました";
    } catch {
      b.textContent = "コピーできませんでした";
    }
    setTimeout(() => (b.textContent = "コピー"), 1500);
  });
  return b;
}

// ---------------------------------------------------------------- boot
async function main() {
  // Login / install redirects come back as #access_token=…&expires_in=… (never sent to any server).
  if (location.hash.includes("=")) {
    const p = new URLSearchParams(location.hash.slice(1));
    if (p.get("access_token")) saveAuth(p.get("access_token"), p.get("expires_in"));
    if (p.get("error")) notice("err", `ログインできませんでした: ${p.get("error")}`);
    if (p.get("setup_action") === "install") toast("GitHub App をインストールしました。ワークフローを読み込んでいます…", 8000);
    history.replaceState(null, "", location.pathname + location.search);
  }
  state.token = loadAuth();
  for (const btn of document.querySelectorAll("[data-copy-from=prev]")) {
    const code = btn.previousElementSibling;
    btn.replaceWith(copyButton(() => code.textContent));
  }
  $("#show-all").addEventListener("change", (e) => {
    state.showAll = e.target.checked;
    renderInstallations();
  });
  $("#reload").addEventListener("click", () => loadInstallations());
  setupChecker();

  try {
    state.config = await api("/api/config");
    if (!state.config.configured) {
      notice("warn", "GitHub App がまだ作成されていません。Worker の管理者は ", h("code", {}, "/setup?token=…"), " を開いて作成してください。");
    }
  } catch (e) {
    notice("err", e.message);
  }
  if (!state.token && localStorage.getItem(EXPIRED_KEY) && state.config?.app?.login_enabled) {
    notice("warn", "ログインの有効期限が切れました。", h("a", { href: loginUrl() }, "もう一度ログイン"), " してください。");
  }
  renderAll();
  if (state.token) {
    await Promise.all([loadUser().then(renderAccount), loadInstallations()]);
  }
}

main();
