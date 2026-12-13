#!/usr/bin/env node
// Builds the GitHub Pages site into docs/ from site/ (templates + translations).
//   node site/build.mjs
// Run `npm run build:ui` in worker/ first if the parser changed (docs/vendor/cf-cron.js).
// Images (icons, OGP, screenshots) are rendered separately: node site/render-images.cjs

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { LANGS, SITE, SOURCES } from "./config.mjs";
import { flag, icon, logo, logoSvg, sprite } from "./src/svg.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const DOCS = join(ROOT, "docs");
const read = (p) => readFileSync(join(ROOT, p), "utf8");
const write = (p, s) => {
  mkdirSync(dirname(join(DOCS, p)), { recursive: true });
  writeFileSync(join(DOCS, p), s);
};
const hash = (s, n = 10) => createHash("sha256").update(s).digest("hex").slice(0, n);
const cspHash = (s) => `'sha256-${createHash("sha256").update(s).digest("base64")}'`;

const cf = await import(pathToFileURL(join(DOCS, "vendor/cf-cron.js")).href);
const T = Object.fromEntries(await Promise.all(LANGS.map(async (l) => [l, (await import(`./i18n/${l}.mjs`)).default])));
checkTranslations();
const ORIGIN = new URL(SITE.url).origin;
const BASE_PATH = new URL(SITE.url).pathname; // "/gha-cron/"
const pathOf = (l) => (l === LANGS[0] ? "" : `${l}/`);
const urlOf = (l) => SITE.url + pathOf(l);
const DEFAULT = LANGS[0];

/** Every language must have exactly the keys (and list lengths) of the first one. */
function checkTranslations() {
  const shape = (v, path, out) => {
    if (Array.isArray(v)) {
      out.push(`${path}[${v.length}]`);
      v.forEach((x, i) => shape(x, `${path}.${i}`, out));
    } else if (v && typeof v === "object") Object.keys(v).sort().forEach((k) => shape(v[k], `${path}.${k}`, out));
    else out.push(`${path}:${typeof v}`);
    return out;
  };
  const plurals = (p) => p.replace(/\.(one|two|few|many|zero):string$/, ".other:string");
  const ref = new Set(shape(T[LANGS[0]], "", []).map(plurals));
  for (const l of LANGS.slice(1)) {
    const got = new Set(shape(T[l], "", []).map(plurals));
    const missing = [...ref].filter((k) => !got.has(k));
    const extra = [...got].filter((k) => !ref.has(k));
    if (missing.length || extra.length) throw new Error(`site/i18n/${l}.mjs: missing ${missing.join(", ") || "-"}; extra ${extra.join(", ") || "-"}`);
  }
}

// ---------------------------------------------------------------- text helpers
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
/** Tiny, safe markup for translations: `code`, **strong**, *em*, [text](url). Everything else is escaped. */
function md(s, vars = {}) {
  const codes = [];
  let out = esc(fill(s, vars)).replace(/`([^`]+)`/g, (_, c) => {
    codes.push(c);
    return `\u0000${codes.length - 1}\u0000`;
  });
  out = out
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>")
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, text, href) => `<a href="${href}">${text}</a>`);
  const unesc = (c) => c.replace(/&(amp|lt|gt|quot|#39);/g, (_, e) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'" })[e]);
  return out.replace(/\u0000(\d+)\u0000/g, (_, i) => codeHtml(unesc(codes[i])));
}
/** Width in monospace columns (CJK characters take two). */
const cols = (s) => [...s].reduce((n, ch) => n + (/[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/.test(ch) ? 2 : 1), 0);
/** Splits code at spaces that are not inside […], <…> or "…". */
function codeWords(s) {
  const out = [];
  let cur = "";
  let depth = 0;
  let quote = false;
  for (const ch of s) {
    if (ch === '"') quote = !quote;
    else if (!quote && (ch === "[" || ch === "<")) depth++;
    else if (!quote && (ch === "]" || ch === ">") && depth) depth--;
    if (ch === " " && !depth && !quote) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  out.push(cur);
  return out;
}
/**
 * Inline code. Browsers may break code after "-" or "/" ("#cf-" / "cron:", "1-" / "5"). Short code stays on one line;
 * longer code breaks only between its words, and a word is broken only if it is too long for a narrow screen.
 */
const NW_COLS = 20;
function codeHtml(raw) {
  if (cols(raw) <= NW_COLS) return `<code class="nw">${esc(raw)}</code>`;
  const word = (w) => (w.length > 1 && cols(w) <= NW_COLS && /[^\p{L}\p{N}_]/u.test(w) ? `<span class="nw">${esc(w)}</span>` : esc(w));
  return `<code>${codeWords(raw).map(word).join(" ")}</code>`;
}
/** The same text without markup (meta tags, JSON-LD, llms.txt). Code is set aside first: `* * * * *` is not emphasis. */
function plain(s, vars = {}) {
  const codes = [];
  return fill(s, vars)
    .replace(/`([^`]+)`/g, (_, c) => `\u0000${codes.push(c) - 1}\u0000`)
    .replace(/\[([^\]]+)\]\([^)\s]+\)/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/\u0000(\d+)\u0000/g, (_, i) => codes[i]);
}
/** Markdown for llms.txt (links kept). */
const mdText = (s, vars = {}) => fill(s, vars).replace(/\*\*([^*]+)\*\*/g, "**$1**");
function fill(s, vars) {
  return String(s).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
}
const LINKS = { ...SOURCES, repo: SITE.repoUrl, app: SITE.appUrl, install: SITE.installUrl, article: SITE.articleUrl };
/** The title of an English source quoted in every language (marked lang="en" on the other pages). */
const BAKE_OFF_TITLE = "A Small Bake-Off for Unreliable GitHub Scheduling";

// ---------------------------------------------------------------- CSS (tokens for light / dark)
const TOKENS = {
  bg: ["#f7f8fc", "#0b1020"],
  surface: ["#ffffff", "#11182b"],
  "surface-2": ["#f0f3f9", "#0e1527"],
  text: ["#0f172a", "#e6eaf5"],
  "text-2": ["#334155", "#c3cadb"],
  muted: ["#526077", "#a3adc4"],
  border: ["#e2e7f0", "#222c45"],
  "border-strong": ["#c3ccdb", "#3a4664"],
  link: ["#4338ca", "#a5b4fc"],
  "link-hover": ["#3730a3", "#c7d2fe"],
  "accent-strong": ["#4f46e5", "#4f46e5"],
  "accent-hover": ["#4338ca", "#4338ca"],
  "accent-soft": ["#eef0ff", "#1c2350"],
  "accent-soft-text": ["#3730a3", "#c7d2fe"],
  focus: ["#4f46e5", "#a5b4fc"],
  "focus-ring": ["rgb(79 70 229 / .22)", "rgb(165 180 252 / .28)"],
  selection: ["rgb(79 70 229 / .18)", "rgb(165 180 252 / .3)"],
  "grad-a": ["#4338ca", "#a5b4fc"],
  "grad-b": ["#9333ea", "#e9b5ff"],
  "glow-a": ["rgb(99 102 241 / .16)", "rgb(99 102 241 / .2)"],
  "glow-b": ["rgb(168 85 247 / .12)", "rgb(168 85 247 / .14)"],
  ok: ["#047857", "#6ee7b7"],
  "ok-soft": ["#e6f7ef", "#0f2a22"],
  "ok-dot": ["#10b981", "#34d399"],
  "ok-ring": ["rgb(16 185 129 / .2)", "rgb(52 211 153 / .2)"],
  warn: ["#965a00", "#fcd34d"],
  "warn-soft": ["#fff5e1", "#2d2410"],
  "warn-line": ["#f2cd86", "#5c4a1a"],
  err: ["#b42318", "#fca5a5"],
  "err-soft": ["#fdecea", "#2e1517"],
  "err-line": ["#f3b7ae", "#5a2a2d"],
  "inline-code-bg": ["#eceff6", "#1b2338"],
  "inline-code-text": ["#24304a", "#dbe2f3"],
  "code-bg": ["#0f172a", "#0a0f1e"],
  "code-border": ["#1e293b", "#1f2a44"],
  "code-text": ["#e2e8f0", "#e2e8f0"],
  "code-muted": ["#a3b1c6", "#a3b1c6"],
  "code-key": ["#93c5fd", "#93c5fd"],
  "code-value": ["#c4b5fd", "#c4b5fd"],
  "code-comment": ["#a3b1c6", "#a3b1c6"],
  "code-hl-bg": ["rgb(251 191 36 / .12)", "rgb(251 191 36 / .12)"],
  "code-hl-line": ["#fbbf24", "#fbbf24"],
  "code-hl-text": ["#fde68a", "#fde68a"],
  "code-btn": ["rgb(255 255 255 / .06)", "rgb(255 255 255 / .06)"],
  "code-btn-hover": ["rgb(255 255 255 / .14)", "rgb(255 255 255 / .14)"],
  "header-bg": ["rgb(247 248 252 / .86)", "rgb(11 16 32 / .82)"],
  "toast-bg": ["#0f172a", "#e6eaf5"],
  "toast-text": ["#ffffff", "#0f172a"],
  "flag-edge": ["rgb(15 23 42 / .18)", "rgb(255 255 255 / .24)"],
  shadow: ["0 1px 2px rgb(15 23 42 / .05), 0 6px 20px -10px rgb(15 23 42 / .14)", "0 1px 2px rgb(0 0 0 / .4), 0 8px 24px -12px rgb(0 0 0 / .55)"],
  "shadow-lg": ["0 12px 32px -12px rgb(15 23 42 / .28), 0 2px 6px rgb(15 23 42 / .06)", "0 16px 40px -12px rgb(0 0 0 / .7), 0 2px 6px rgb(0 0 0 / .4)"],
  "shadow-xl": ["0 24px 60px -24px rgb(30 27 75 / .45), 0 4px 12px rgb(15 23 42 / .08)", "0 24px 60px -20px rgb(0 0 0 / .8), 0 4px 12px rgb(0 0 0 / .45)"],
};
export const THEME_COLORS = { light: TOKENS.bg[0], dark: TOKENS.bg[1] };
// Paper: always the light colors, and the code blocks dark on white (backgrounds are usually not printed).
const PRINT = {
  ...Object.fromEntries(Object.entries(TOKENS).map(([k, v]) => [k, v[0]])),
  "code-bg": "#ffffff",
  "code-border": "#c3ccdb",
  "code-text": "#0f172a",
  "code-muted": "#526077",
  "code-key": "#1d4ed8",
  "code-value": "#6d28d9",
  "code-comment": "#526077",
  "code-hl-bg": "transparent",
  "code-hl-line": "#b45309",
  "code-hl-text": "#92400e",
};
const vars = (i) => Object.entries(TOKENS).map(([k, v]) => `--${k}:${v[i]}`).join(";");
const css =
  `:root{color-scheme:light;${vars(0)}}` +
  `@media (prefers-color-scheme:dark){:root:not([data-theme=light]){color-scheme:dark;${vars(1)}}}` +
  `:root[data-theme=dark]{color-scheme:dark;${vars(1)}}` +
  `@media print{:root,:root[data-theme],:root:not([data-theme=light]){color-scheme:light;${Object.entries(PRINT).map(([k, v]) => `--${k}:${v}`).join(";")}}}` +
  read("site/src/style.css")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\s*\n\s*/g, "")
    .replace(/\s*([{};,>])\s*/g, "$1")
    .replace(/;}/g, "}");

// ---------------------------------------------------------------- assets (content-hashed URLs)
const vendor = read("docs/vendor/cf-cron.js");
const VENDOR_URL = `vendor/cf-cron.js?v=${hash(vendor)}`;
const appSrc = read("site/src/app.js").replace(`"./vendor/cf-cron.js"`, `"./${VENDOR_URL}"`);
if (!appSrc.includes(VENDOR_URL)) throw new Error("app.js must import ./vendor/cf-cron.js");
write("app.js", appSrc);
const APP_URL = `app.js?v=${hash(appSrc)}`;

// ---------------------------------------------------------------- inline head script
// Runs before the first paint: applies the saved theme; on the root page it also sends people to
// their language (saved choice first, then the browser's languages). Language pages never redirect.
// A sign-in comes back as #access_token=…: then the root page does not redirect here. app.js takes the token
// out of the URL first and redirects after that, so the token is not written into a second history entry.
const LANG_KEY = "gha-cron:lang";
const AUTH_KEY = "gha-cron:auth"; // must match app.js
const THEME_KEY = "gha-cron:theme";
function headScript(isRoot) {
  const targets = JSON.stringify(Object.fromEntries(LANGS.filter((l) => l !== DEFAULT).map((l) => [l, pathOf(l)])));
  const redirect = isRoot
    ? `try{var L=${targets},o=Object.prototype.hasOwnProperty,p=localStorage.getItem("${LANG_KEY}");if(p!=="${DEFAULT}"&&!o.call(L,p)){p=null;var a=navigator.languages||[navigator.language||""];for(var i=0;i<a.length;i++){var c=String(a[i]).toLowerCase().split("-")[0];if(c==="${DEFAULT}"||o.call(L,c)){p=c;break}}}if(p&&o.call(L,p)){if(/[#&]access_token=/.test(location.hash))d.setAttribute("data-lang-redirect",L[p]);else location.replace(L[p]+location.search+location.hash)}}catch(e){}`
    : "";
  // "authed" shows the dashboard before the first paint for people who are signed in (no layout shift).
  // Not inside a frame: app.js does not use the sign-in there.
  const authed = `try{if(window.top===window.self){var s=JSON.parse(localStorage.getItem("${AUTH_KEY}")||"null");if(s&&s.token&&(!s.expiresAt||s.expiresAt>Date.now()+6e4)||/[#&]access_token=/.test(location.hash))d.classList.add("authed")}}catch(e){}`;
  // The saved theme, and the browser's UI color (theme-color, above this script) to match it.
  const theme = `try{var t=localStorage.getItem("${THEME_KEY}");if(t==="light"||t==="dark"){d.setAttribute("data-theme",t);d.setAttribute("data-theme-pref",t);var m=document.querySelectorAll('meta[name="theme-color"]');for(var j=0;j<m.length;j++)m[j].setAttribute("content",${JSON.stringify(THEME_COLORS)}[t])}}catch(e){}`;
  // Opened at a #section, reloaded, or back/forward: every section is laid out at once (".nodefer" in style.css), so
  // the browser scrolls to the right place.
  const nodefer = `try{var n=performance.getEntriesByType&&performance.getEntriesByType("navigation")[0];if(location.hash.length>1||n&&(n.type==="reload"||n.type==="back_forward"))d.classList.add("nodefer")}catch(e){}`;
  return `(function(){var d=document.documentElement;d.classList.add("js");${theme}${nodefer}${redirect}${authed}})();`;
}

// ---------------------------------------------------------------- page pieces
function updatedLine(t) {
  const d = new Intl.DateTimeFormat(t.intl, { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${SITE.updated}T00:00:00Z`));
  const [before, after = ""] = t.footer.updated.split("{date}");
  return `${esc(before)}<time datetime="${SITE.updated}">${esc(d)}</time>${esc(after)}`;
}
const YAML = (lines) =>
  lines
    .map((l) => {
      const m = /^(\s*)(#.*)$/.exec(l);
      if (m) return `${m[1]}<span class="hl">${esc(m[2])}</span>`;
      const kv = /^(\s*)(- )?([\w-]+)(:)(.*)$/.exec(l);
      if (kv) return `${kv[1]}${kv[2] ?? ""}<span class="tk">${esc(kv[3])}</span>${kv[4]}${kv[5] ? `<span class="tv">${esc(kv[5])}</span>` : ""}`;
      return esc(l);
    })
    .join("\n");

function heroYaml(t) {
  return [
    "name: nightly",
    "on:",
    `  #cf-cron: 0 9 * * 1-5 timezone=${t.tz}`,
    "  workflow_dispatch:",
    "jobs:",
    "  build:",
    "    runs-on: ubuntu-latest",
    "    steps:",
    "      - run: ./nightly.sh",
  ];
}
function guideYaml(t) {
  return [
    "name: nightly",
    "on:",
    `  #cf-cron: 0 9 * * 1-5 timezone=${t.tz}`,
    `  #cf-cron: 0 21 * * * timezone=${t.tz} inputs.mode=night`,
    "  workflow_dispatch:",
    "    inputs:",
    "      mode: { default: day }",
    "jobs:",
    "  run:",
    "    runs-on: ubuntu-latest",
    "    steps:",
    '      - run: echo "mode=${{ inputs.mode }}"',
  ];
}

const EXAMPLES = (t) => [
  `0 9 * * 1-5 timezone=${t.tz}`,
  "*/15 9-18 * * 1-5",
  `0 10 * * MON#2 timezone=${t.tz}`,
  `0 0 L * * timezone=${t.tz} ref=release`,
  `@daily inputs.target="all users"`,
];

/**
 * The time zone as the line writes it. Engines give some zones another name ("Asia/Ho_Chi_Minh" → "Asia/Saigon",
 * "Asia/Kolkata" → "Asia/Calcutta"): the written name is shown then. Only a difference in case is corrected.
 * Same function in app.js.
 */
function tzName(spec) {
  const m = [...String(spec.raw || "").matchAll(/(?:^|\s)(?:timezone|tz)=(["']?)([^\s"']+)\1(?=\s|$)/gi)].pop();
  return m && m[2].toLowerCase() !== spec.timezone.toLowerCase() ? m[2] : spec.timezone;
}

function describeSpec(raw, t) {
  const s = cf.parseSpec(raw, 1, Date.parse(`${SITE.updated}T00:00:00Z`), cf.messagesFor(t.code));
  if (s.error) throw new Error(`example "${raw}" (${t.code}): ${s.error}`);
  if (!cf.describeIn(s.cron, t.code)) throw new Error(`example "${raw}" (${t.code}): no ${t.code} description (it would fall back to English)`);
  return s;
}

/**
 * Narrow screens show these tables as stacked blocks (display: block), and some browsers then stop exposing them
 * as tables. Explicit roles keep the table semantics, so the visible labels (data-label) can stay decoration.
 */
const tableRoles = (html) =>
  html
    .replace(/<table class="([^"]*)">/g, '<table class="$1" role="table">')
    .replace(/<(thead|tbody)>/g, '<$1 role="rowgroup">')
    .replace(/<tr>/g, '<tr role="row">')
    .replace(/<th scope="col">/g, '<th scope="col" role="columnheader">')
    .replace(/<th scope="row">/g, '<th scope="row" role="rowheader">')
    .replace(/<td(?=[ >])/g, '<td role="cell"');

function codeBlock(id, title, lines, t) {
  return `<div class="code-block"><div class="code-head"><span id="${id}-title">${esc(title)}</span><button class="btn btn-sm copy-btn js-only" type="button" data-copy="${id}" aria-describedby="${id}-title">${icon("copy")}<span>${esc(t.copy)}</span></button></div><pre id="${id}" tabindex="0" role="region" aria-labelledby="${id}-title"><code>${YAML(lines)}</code></pre></div>`;
}

function langMenu(t, depth) {
  const items = LANGS.map((l) => {
    const o = T[l];
    const href = depth + pathOf(l) || "./";
    const cur = l === t.code ? ` aria-current="true"` : "";
    return `<li><a href="${href}" hreflang="${o.htmlLang}" lang="${o.htmlLang}" data-lang="${l}"${cur}>${flag(o.flag)}<span>${esc(o.name)}</span>${l === t.code ? "" : `<span class="en-name" lang="${t.htmlLang}">${esc(t.langNames[l])}</span>`}${icon("check")}</a></li>`;
  }).join("");
  return `<details class="menu lang-menu"><summary>${flag(t.flag)}<span class="lang-code" aria-hidden="true">${esc(t.code)}</span><span class="vh">${esc(t.langMenu.label)}: ${esc(t.name)} (${esc(t.code.toUpperCase())})</span>${icon("chevron")}</summary><ul class="menu-list">${items}</ul></details>`;
}

function page(l) {
  const t = T[l];
  const isRoot = l === DEFAULT;
  const depth = isRoot ? "" : "../";
  const url = urlOf(l);
  const loginUrl = `${SITE.apiBase}/auth/login?return_to=${encodeURIComponent(url)}`;
  const v = { ...LINKS, login: loginUrl };
  const head = headScript(isRoot);
  const ogImage = `${SITE.url}og/${l}.jpg`;
  const checkerSpec = describeSpec(t.checker.example, t);
  const heroSpec = describeSpec(`0 9 * * 1-5 timezone=${t.tz}`, t);

  const hreflangs =
    LANGS.map((x) => `<link rel="alternate" hreflang="${T[x].htmlLang}" href="${urlOf(x)}">`).join("") +
    `<link rel="alternate" hreflang="x-default" href="${urlOf(DEFAULT)}">`;
  const ogAlternates = LANGS.filter((x) => x !== l)
    .map((x) => `<meta property="og:locale:alternate" content="${T[x].ogLocale}">`)
    .join("");

  // ---- body
  const header = `<header class="site-header"><div class="wrap header-row">
<a class="brand" href="./">${logo()}<span class="brand-name">gha-cron</span></a>
<nav class="main-nav" aria-label="${esc(t.nav.label)}"><ul><li><a href="#checker">${esc(t.nav.checker)}</a></li><li><a href="#how">${esc(t.nav.how)}</a></li><li><a href="#guide">${esc(t.nav.guide)}</a></li><li><a href="#faq">${esc(t.nav.faq)}</a></li></ul></nav>
<div class="header-actions">${langMenu(t, depth)}<button class="btn btn-ghost icon-btn theme-btn js-only" type="button" id="theme-btn" aria-label="${esc(t.theme.system)}" title="${esc(t.theme.system)}">${icon("system", "icon t-system")}${icon("sun", "icon t-light")}${icon("moon", "icon t-dark")}</button>
<div id="account" class="account"><a class="btn btn-primary btn-sm" href="${esc(loginUrl)}">${icon("github")}<span class="signin-text-long">${esc(t.signIn.long)}</span><span class="signin-text-short">${esc(t.signIn.short)}</span></a></div></div>
</div></header>`;

  const hero = `<section class="hero" aria-labelledby="hero-title"><div class="wrap hero-grid">
<div class="hero-copy"><p class="eyebrow"><span class="dot" aria-hidden="true"></span>${esc(t.hero.eyebrow)}</p>
<h1 id="hero-title">${md(t.hero.title).replace(/(<em>[^<]+<\/em>)([^\s<]*)/, '<span class="nw">$1$2</span>')}</h1>
<p class="lead">${md(t.hero.lead, v)}</p>
<div class="hero-cta"><a class="btn btn-primary btn-lg" href="${esc(SITE.installUrl)}">${icon("github")}<span>${esc(t.hero.install)}</span></a><a class="btn btn-secondary btn-lg" href="#checker"><span>${esc(t.hero.try)}</span>${icon("arrow")}</a></div>
<p class="hero-signin" id="hero-signin">${md(t.hero.signIn, v)}</p></div>
<div class="hero-art"><figure class="window"><div class="window-bar" aria-hidden="true"><i></i><i></i><i></i><span class="window-title">.github/workflows/nightly.yml</span></div>
<pre tabindex="0" role="region" aria-label="${esc(t.hero.codeLabel)}"><code>${YAML(heroYaml(t))}</code></pre>
<figcaption class="window-note">${icon("clock")}<span>${esc(cf.describe(heroSpec.cron, t.code))} (${esc(tzName(heroSpec))})</span></figcaption></figure>
<dl class="race"><div class="slow"><dt>${icon("alert")}<code>schedule:</code></dt><dd>${esc(t.hero.raceSlow)}</dd></div><div class="fast"><dt>${icon("check")}gha-cron</dt><dd>${esc(t.hero.raceFast)}</dd></div></dl>
<p class="race-source">${md(t.hero.raceSource, v)}</p></div>
</div></section>`;

  const features = `<section class="section section-alt defer" id="why" aria-labelledby="why-title"><div class="wrap">
<div class="section-head"><p class="kicker">${esc(t.features.kicker)}</p><h2 id="why-title">${esc(t.features.title)}</h2></div>
<ul class="features">${t.features.items.map((f) => `<li class="card feature"><div class="feature-icon">${icon(f.icon)}</div><h3>${esc(f.title)}</h3><p>${md(f.text, v)}</p></li>`).join("")}</ul>
</div></section>`;

  const dash = `<section id="schedules" class="section dash" aria-labelledby="dash-title"><div class="wrap">
<div class="dash-head"><h2 id="dash-title">${esc(t.dash.title)}</h2><div class="dash-tools">
<label class="switch"><input type="checkbox" id="show-all"><span>${esc(t.dash.showAll)}</span></label>
<button class="btn btn-ghost btn-sm" id="reload" type="button">${icon("refresh")}<span>${esc(t.dash.reload)}</span></button>
<a class="btn btn-ghost btn-sm" id="add-repos" href="${esc(SITE.installUrl)}">${icon("github")}<span>${esc(t.dash.addRepos)}</span></a></div></div>
<div id="summary" class="stats"></div><div id="installations"></div>
</div></section>`;

  const runsPlaceholder = Array.from({ length: 8 }, () => `<li class="run"><b>—</b><span>&nbsp;</span></li>`).join("");
  const checker = `<section id="checker" class="section" aria-labelledby="checker-title"><div class="wrap">
<div class="section-head"><p class="kicker">${esc(t.checker.kicker)}</p><h2 id="checker-title">${esc(t.checker.title)}</h2><p class="section-lead">${md(t.checker.lead, v)}</p></div>
<div class="card checker-card">
<form id="checker-form" class="checker-form" action="#checker" toolname="check_cf_cron" tooldescription="Checks one gha-cron schedule line (the text after '#cf-cron:': a 5-field cron expression or @daily-style nickname, plus optional timezone=, ref= and inputs.NAME= options) and returns whether it is valid, what it means and its next run times. Read-only; it changes nothing." toolautosubmit>
<div class="field"><label for="spec">#cf-cron:</label><input id="spec" name="spec" type="text" value="${esc(t.checker.example)}" spellcheck="false" autocomplete="off" autocapitalize="off" autocorrect="off" enterkeyhint="done" aria-describedby="checker-hint" toolparamdescription="Text after '#cf-cron:', for example: 0 9 * * 1-5 timezone=Asia/Tokyo"></div>
<button class="btn btn-primary" type="submit">${esc(t.checker.button)}</button>
</form>
<p id="checker-hint" class="hint">${md(t.checker.hint, v)}</p>
<div id="checker-result">
<p class="vh" id="checker-live" aria-live="polite" aria-atomic="true"></p>
<div class="result-head" id="checker-status"><span class="badge badge-ok">${esc(t.app.valid)}</span><span>${esc(cf.describe(checkerSpec.cron, t.code))}</span><span class="badge">${esc(tzName(checkerSpec))}</span></div>
<p class="runs-title" id="runs-title">${esc(t.checker.runs)}</p>
<ol class="runs" id="runs" aria-labelledby="runs-title">${runsPlaceholder}</ol>
<noscript><p class="hint">${esc(t.checker.noscript)}</p></noscript>
${codeBlock("checker-snippet", t.checker.snippet, ["on:", `  #cf-cron: ${checkerSpec.raw}`, "  workflow_dispatch:"], t)}
</div></div>
</div></section>`;

  const how = `<section id="how" class="section defer" aria-labelledby="how-title"><div class="wrap">
<div class="section-head"><p class="kicker">${esc(t.how.kicker)}</p><h2 id="how-title">${esc(t.how.title)}</h2><p class="section-lead">${md(t.how.lead, v)}</p></div>
<ol class="steps">${t.how.steps.map((s) => `<li class="card step"><h3>${md(s.title)}</h3><p>${md(s.text, v)}</p></li>`).join("")}</ol>
<h3 class="subhead">${esc(t.how.underTitle)}</h3>
<ul class="bullets">${t.how.under.map((b) => `<li>${md(b, v)}</li>`).join("")}</ul>
</div></section>`;

  const examples = EXAMPLES(t)
    .map((raw) => {
      const s = describeSpec(raw, t);
      const extras = [s.ref ? `ref=${s.ref}` : "", ...Object.entries(s.inputs || {}).map(([k, val]) => `${k}=${val}`)].filter(Boolean);
      return `<tr><td data-label="${esc(t.guide.examplesHead[0])}">${codeHtml(`#cf-cron: ${raw}`)}</td><td data-label="${esc(t.guide.examplesHead[1])}">${esc(cf.describe(s.cron, t.code))} <span class="badge">${esc(tzName(s))}</span>${extras.length ? `<div class="chips">${extras.map((x) => `<span class="chip">${esc(x)}</span>`).join("")}</div>` : ""}</td></tr>`;
    })
    .join("");
  const guide = `<section id="guide" class="section section-alt defer" aria-labelledby="guide-title"><div class="wrap">
<div class="section-head"><p class="kicker">${esc(t.guide.kicker)}</p><h2 id="guide-title">${esc(t.guide.title)}</h2><p class="section-lead">${md(t.guide.lead, v)}</p></div>
<div class="guide-grid"><div><h3>${esc(t.guide.exampleTitle)}</h3>${codeBlock("guide-yaml", ".github/workflows/nightly.yml", guideYaml(t), t)}
<ul class="bullets">${t.guide.notes.map((n) => `<li>${md(n, v)}</li>`).join("")}</ul></div>
<div><h3>${esc(t.guide.syntaxTitle)}</h3><p class="syntax">${codeHtml(t.guide.syntax)}</p>
<div class="table-wrap">${tableRoles(`<table class="ref stack"><tbody>${t.guide.table.map((r) => `<tr><th scope="row">${md(r.k)}</th><td>${md(r.v, v)}</td></tr>`).join("")}</tbody></table>`)}</div>
<h3>${esc(t.guide.examplesTitle)}</h3>
<div class="table-wrap">${tableRoles(`<table class="examples stack"><thead><tr><th scope="col">${esc(t.guide.examplesHead[0])}</th><th scope="col">${esc(t.guide.examplesHead[1])}</th></tr></thead><tbody>${examples}</tbody></table>`)}</div></div></div>
</div></section>`;

  const mark = (ok, text) => `<span class="${ok ? "yes" : "no"}">${icon(ok ? "check" : "alert")}<span>${md(text, v)}</span></span>`;
  const compare = `<section id="compare" class="section defer" aria-labelledby="compare-title"><div class="wrap">
<div class="section-head"><p class="kicker">${esc(t.compare.kicker)}</p><h2 id="compare-title">${esc(t.compare.title)}</h2><p class="section-lead">${md(t.compare.lead, v)}</p></div>
<div class="table-wrap">${tableRoles(`<table class="compare stack"><thead><tr><th scope="col">${esc(t.compare.head[0])}</th><th scope="col">${md(t.compare.head[1])}</th><th scope="col">${md(t.compare.head[2])}</th></tr></thead><tbody>
${t.compare.rows.map((r) => `<tr><th scope="row">${md(r[0])}</th><td data-label="${esc(plain(t.compare.head[1]))}">${mark(r[2], r[1])}</td><td data-label="${esc(plain(t.compare.head[2]))}">${mark(r[4], r[3])}</td></tr>`).join("")}
</tbody></table>`)}</div>
<p class="sources">${md(t.compare.sources, v).replace(BAKE_OFF_TITLE, (m) => `<cite${t.code === "en" ? "" : ' lang="en"'}>${m}</cite>`)}</p>
</div></section>`;

  const faq = `<section id="faq" class="section section-alt defer" aria-labelledby="faq-title"><div class="wrap">
<div class="section-head center"><p class="kicker">${esc(t.faq.kicker)}</p><h2 id="faq-title">${esc(t.faq.title)}</h2></div>
<div class="faq">${t.faq.items.map((q, i) => `<details id="faq-${i + 1}"${i === 0 ? " open" : ""}><summary><span>${esc(q.q)}</span>${icon("chevron")}</summary><div class="answer">${q.a.map((p) => `<p>${md(p, v)}</p>`).join("")}</div></details>`).join("")}</div>
</div></section>`;

  const cta = `<section class="section defer" aria-labelledby="cta-title"><div class="wrap"><div class="cta-band"><div><h2 id="cta-title">${esc(t.cta.title)}</h2><p>${md(t.cta.text, v)}</p></div>
<div class="hero-cta"><a class="btn btn-primary btn-lg" href="${esc(SITE.installUrl)}">${icon("github")}<span>${esc(t.cta.install)}</span></a><a class="btn btn-secondary btn-lg" href="${esc(SITE.repoUrl)}"><span>${esc(t.cta.source)}</span>${icon("external")}</a></div></div></div></section>`;

  const footer = `<footer class="site-footer defer"><div class="wrap"><div class="footer-grid">
<div class="footer-brand"><a class="brand" href="./">${logo()}<span>gha-cron</span></a><p>${esc(t.footer.tagline)}</p></div>
<div><h2>${esc(t.footer.project)}</h2><ul>
<li><a href="${esc(SITE.repoUrl)}">${icon("github")}${esc(t.footer.source)}</a></li>
<li><a href="${esc(SITE.appUrl)}">${icon("external")}${esc(t.footer.app)}</a></li>
<li><a href="${depth}llms.txt">${icon("file")}${esc(t.footer.llms)}</a></li>
<li><a href="${esc(SITE.articleUrl)}" hreflang="ja">${icon("external")}${esc(t.footer.article)}</a></li>
<li id="install-app-item" hidden><button type="button" id="install-app">${icon("download")}${esc(t.footer.installApp)}</button></li></ul></div>
<div><h2>${esc(t.footer.languages)}</h2><ul class="lang-list">${LANGS.map((x) => `<li><a href="${depth + pathOf(x) || "./"}" hreflang="${T[x].htmlLang}" lang="${T[x].htmlLang}" data-lang="${x}"${x === l ? ` aria-current="page"` : ""}>${flag(T[x].flag)}${esc(T[x].name)}</a></li>`).join("")}</ul></div>
</div>
<div class="footer-bottom"><p>${updatedLine(t)}</p><p>${esc(t.footer.trademark)}</p></div>
</div></footer>`;

  // ---- structured data (visible content only)
  const faqLd = t.faq.items.map((q) => ({ "@type": "Question", name: q.q, acceptedAnswer: { "@type": "Answer", text: q.a.map((p) => plain(p, v)).join("\n\n") } }));
  const ld = {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "WebSite", "@id": `${SITE.url}#website`, url: SITE.url, name: "gha-cron", inLanguage: LANGS.map((x) => T[x].htmlLang), publisher: { "@id": `${SITE.url}#author` } },
      { "@type": "Person", "@id": `${SITE.url}#author`, name: SITE.author.name, url: SITE.author.url },
      {
        "@type": "WebPage",
        "@id": `${url}#webpage`,
        url,
        name: t.meta.title,
        description: t.meta.description,
        inLanguage: t.htmlLang,
        isPartOf: { "@id": `${SITE.url}#website` },
        about: { "@id": `${SITE.url}#app` },
        primaryImageOfPage: { "@type": "ImageObject", url: ogImage, width: 1200, height: 630 },
        datePublished: SITE.published,
        dateModified: SITE.updated,
      },
      {
        "@type": "SoftwareApplication",
        "@id": `${SITE.url}#app`,
        name: "gha-cron",
        alternateName: SITE.appName,
        description: plain(t.meta.appDescription),
        url: SITE.url,
        installUrl: SITE.installUrl,
        applicationCategory: "DeveloperApplication",
        operatingSystem: "Web",
        offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
        featureList: t.features.items.map((f) => f.title),
        author: { "@id": `${SITE.url}#author` },
        sameAs: [SITE.repoUrl, SITE.appUrl],
        softwareHelp: { "@type": "CreativeWork", url: `${url}#guide` },
      },
      {
        "@type": "HowTo",
        "@id": `${url}#how`,
        name: t.how.title,
        inLanguage: t.htmlLang,
        step: t.how.steps.map((s, i) => ({ "@type": "HowToStep", position: i + 1, name: plain(s.title), text: plain(s.text, v) })),
      },
      { "@type": "FAQPage", "@id": `${url}#faq`, inLanguage: t.htmlLang, mainEntity: faqLd },
    ],
  };
  const jsonForScript = (o) => JSON.stringify(o).replace(/</g, "\\u003c");

  const pageData = {
    lang: t.code,
    intl: t.intl,
    url,
    depth,
    apiBase: SITE.apiBase,
    installUrl: SITE.installUrl,
    appUrl: SITE.appUrl,
    githubApi: SITE.githubApi,
    langKey: LANG_KEY,
    themeKey: THEME_KEY,
    themeColors: THEME_COLORS,
    theme: t.theme,
    strings: { ...t.app, copy: t.copy, copied: t.copied, copyFailed: t.copyFailed },
  };

  const csp = [
    "default-src 'self'",
    `script-src 'self' ${cspHash(head)}`,
    `style-src 'self' ${cspHash(css)}`,
    "img-src 'self' data: https://avatars.githubusercontent.com",
    // localhost: app.js accepts ?api=http://127.0.0.1:8799 only on a local page (the demo in README.md).
    `connect-src 'self' ${new URL(SITE.apiBase).origin} ${new URL(SITE.githubApi).origin} http://localhost:* http://127.0.0.1:*`,
    "manifest-src 'self'",
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
  ].join("; ");

  return `<!DOCTYPE html>
<html lang="${t.htmlLang}" dir="ltr" data-theme-pref="system">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="theme-color" content="${THEME_COLORS.light}" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="${THEME_COLORS.dark}" media="(prefers-color-scheme: dark)">
<script>${head}</script>
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(t.meta.title)}</title>
<meta name="description" content="${esc(t.meta.description)}">
<meta name="robots" content="index, follow, max-image-preview:large, max-snippet:-1">
<meta name="referrer" content="no-referrer">
<meta name="color-scheme" content="light dark">
<meta name="author" content="${esc(SITE.author.name)}">
<link rel="canonical" href="${url}">
${hreflangs}
<link rel="manifest" href="manifest.webmanifest">
<link rel="icon" href="${depth}icons/favicon.svg" type="image/svg+xml">
<link rel="icon" href="${depth}icons/favicon-32.png" sizes="32x32" type="image/png">
<link rel="apple-touch-icon" href="${depth}icons/apple-touch-icon.png">
<link rel="ard" href="${depth}ard.json" type="application/json">
<meta property="og:type" content="website">
<meta property="og:site_name" content="gha-cron">
<meta property="og:title" content="${esc(t.meta.title)}">
<meta property="og:description" content="${esc(t.meta.description)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${ogImage}">
<meta property="og:image:type" content="image/jpeg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${esc(t.meta.ogImageAlt)}">
<meta property="og:locale" content="${t.ogLocale}">
${ogAlternates}
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(t.meta.title)}">
<meta name="twitter:description" content="${esc(t.meta.description)}">
<meta name="twitter:image" content="${ogImage}">
<meta name="twitter:image:alt" content="${esc(t.meta.ogImageAlt)}">
<style>${css}</style>
<link rel="modulepreload" href="${depth}${VENDOR_URL}">
<script type="module" src="${depth}${APP_URL}"></script>
<script type="application/ld+json">${jsonForScript(ld)}</script>
</head>
<body>
${sprite()}
<a class="skip-link" href="#main">${esc(t.skip)}</a>
${header}
<main id="main" tabindex="-1">
<div class="wrap notice-area" id="notice"></div>
${hero}
${dash}
${checker}
${features}
${how}
${guide}
${compare}
${faq}
${cta}
</main>
${footer}
<div id="toast" class="toast" role="status"></div>
<script type="application/json" id="page-data">${jsonForScript(pageData)}</script>
</body>
</html>
`;
}

// ---------------------------------------------------------------- write pages + manifests
const pages = {};
for (const l of LANGS) {
  const html = page(l);
  pages[l] = html;
  write(`${pathOf(l)}index.html`, html);
  const t = T[l];
  const manifest = {
    id: BASE_PATH,
    name: "gha-cron",
    short_name: "gha-cron",
    description: plain(t.meta.appDescription),
    lang: t.htmlLang,
    dir: "ltr",
    start_url: `${BASE_PATH}${pathOf(l)}`,
    scope: BASE_PATH,
    display: "standalone",
    background_color: THEME_COLORS.light,
    theme_color: THEME_COLORS.light,
    categories: ["developer", "productivity", "utilities"],
    icons: [
      { src: `${BASE_PATH}icons/icon-192.png`, sizes: "192x192", type: "image/png", purpose: "any" },
      { src: `${BASE_PATH}icons/icon-512.png`, sizes: "512x512", type: "image/png", purpose: "any" },
      { src: `${BASE_PATH}icons/maskable-512.png`, sizes: "512x512", type: "image/png", purpose: "maskable" },
      { src: `${BASE_PATH}icons/favicon.svg`, sizes: "any", type: "image/svg+xml", purpose: "any" },
    ],
    shortcuts: [
      { name: t.nav.checker, url: `${BASE_PATH}${pathOf(l)}#checker`, icons: [{ src: `${BASE_PATH}icons/icon-192.png`, sizes: "192x192" }] },
      { name: t.nav.guide, url: `${BASE_PATH}${pathOf(l)}#guide`, icons: [{ src: `${BASE_PATH}icons/icon-192.png`, sizes: "192x192" }] },
    ],
    screenshots: [
      { src: `${BASE_PATH}screenshots/${l}-wide.jpg`, sizes: "1280x800", type: "image/jpeg", form_factor: "wide", label: plain(t.meta.title) },
      { src: `${BASE_PATH}screenshots/${l}-narrow.jpg`, sizes: "750x1334", type: "image/jpeg", form_factor: "narrow", label: plain(t.meta.title) },
    ],
  };
  write(`${pathOf(l)}manifest.webmanifest`, JSON.stringify(manifest, null, 2) + "\n");
}

// ---------------------------------------------------------------- icons (SVG; PNGs come from render-images.cjs)
write("icons/favicon.svg", logoSvg({ size: 32 }) + "\n");

// ---------------------------------------------------------------- service worker
// The files it saves for offline use, each with the SHA-256 of the bytes written here. The service worker keeps
// and serves a file only while it has exactly these bytes. The PNG icons come from render-images.cjs, which runs
// this build again afterwards so that their hashes are current.
const offlineFiles = [
  ...LANGS.map((l) => pathOf(l)),
  APP_URL,
  VENDOR_URL,
  ...LANGS.map((l) => `${pathOf(l)}manifest.webmanifest`),
  "icons/favicon.svg",
  "icons/favicon-32.png",
  "icons/icon-192.png",
  "icons/apple-touch-icon.png",
];
const fileOf = (p) => join(DOCS, (p.split("?")[0] || "./").replace(/(^|\/)$/, "$1index.html").replace(/^\.\//, ""));
const FILES = Object.fromEntries(
  offlineFiles
    .filter((p) => existsSync(fileOf(p)))
    .map((p) => [p || "./", createHash("sha256").update(readFileSync(fileOf(p))).digest("hex")]),
);
const swVersion = hash(JSON.stringify(FILES));
write(
  "sw.js",
  read("site/src/sw.js")
    .replace("__VERSION__", swVersion)
    .replace("__FILES__", JSON.stringify(FILES, null, 2))
    .replace("__LANGS__", JSON.stringify(LANGS.filter((l) => l !== DEFAULT).map((l) => pathOf(l)))),
);

// ---------------------------------------------------------------- 404
const t0 = T[DEFAULT];
write(
  "404.html",
  `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Page not found — gha-cron</title><meta name="robots" content="noindex">
<meta name="color-scheme" content="light dark">
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.6 system-ui,sans-serif;background:#f7f8fc;color:#0f172a}main{padding:2rem;max-width:34rem}a{color:#4338ca}ul{padding-left:1.2rem}@media (prefers-color-scheme:dark){body{background:#0b1020;color:#e6eaf5}a{color:#a5b4fc}}</style>
</head><body><main><h1>Page not found</h1><p>This page does not exist. Go to the gha-cron home page:</p><ul>
${LANGS.map((l) => `<li><a href="${BASE_PATH}${pathOf(l)}" hreflang="${T[l].htmlLang}" lang="${T[l].htmlLang}">${esc(T[l].name)}</a></li>`).join("\n")}
</ul></main></body></html>
`,
);

// ---------------------------------------------------------------- sitemap
const alternates = LANGS.map((x) => `    <xhtml:link rel="alternate" hreflang="${T[x].htmlLang}" href="${urlOf(x)}"/>`).join("\n") + `\n    <xhtml:link rel="alternate" hreflang="x-default" href="${urlOf(DEFAULT)}"/>`;
write(
  "sitemap.xml",
  `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
${LANGS.map((l) => `  <url>\n    <loc>${urlOf(l)}</loc>\n    <lastmod>${SITE.updated}</lastmod>\n${alternates}\n  </url>`).join("\n")}
</urlset>
`,
);

// ---------------------------------------------------------------- llms.txt / llms-full.txt (English)
const e = T[DEFAULT];
const ev = { ...LINKS, login: `${SITE.apiBase}/auth/login` };
const yamlBlock = (lines) => "```yaml\n" + lines.join("\n") + "\n```";
write(
  "llms.txt",
  `# gha-cron

> ${plain(e.meta.appDescription)}

${plain(e.hero.lead, ev)}

- GitHub App name: ${SITE.appName} (${SITE.appUrl})
- Syntax: \`#cf-cron: <cron> [timezone=Area/City] [ref=branch] [inputs.NAME=value]\` under \`on:\`, next to \`workflow_dispatch:\`
- Shortest interval: 1 minute. Time zones: any IANA zone. Default branch unless \`ref=\` is given.
- Last updated: ${SITE.updated}

## Docs

- [gha-cron (English)](${urlOf("en")}): overview, cron checker, guide, comparison with \`schedule:\` and FAQ
${LANGS.filter((l) => l !== "en").map((l) => `- [gha-cron (${T.en.langNames[l]}, ${T[l].name})](${urlOf(l)}): the same page in ${T.en.langNames[l]}`).join("\n")}
- [Full documentation](${SITE.url}llms-full.txt): everything on the page as Markdown
- [Agent skill: add #cf-cron schedules](${SITE.url}skill/SKILL.md): instructions for coding agents

## Source

- [Source code](${SITE.repoUrl}): Cloudflare Worker (TypeScript) and this site
- [GitHub App](${SITE.appUrl}): install it on the repositories to run

## Optional

- [Article (Japanese)](${SITE.articleUrl}): why \`schedule:\` runs late and how gha-cron works
- [GitHub Docs: schedule](${SOURCES.ghDocsSchedule})
`,
);
write(
  "llms-full.txt",
  `# gha-cron — run GitHub Actions cron on time

> ${plain(e.meta.appDescription)}

Last updated: ${SITE.updated}. Page: ${urlOf("en")} (also in ${LANGS.filter((l) => l !== "en").map((l) => T.en.langNames[l]).join(", ")}).

${mdText(e.hero.lead, ev)}

## Why

${e.features.items.map((f) => `- **${f.title}**: ${mdText(f.text, ev)}`).join("\n")}

## How it works

${e.how.steps.map((s, i) => `${i + 1}. **${plain(s.title)}**: ${mdText(s.text, ev)}`).join("\n")}

${e.how.under.map((b) => `- ${mdText(b, ev)}`).join("\n")}

## Guide

${yamlBlock(guideYaml(e))}

${e.guide.notes.map((n) => `- ${mdText(n, ev)}`).join("\n")}

### Syntax

\`${e.guide.syntax}\`

${e.guide.table.map((r) => `- ${mdText(r.k)}: ${mdText(r.v, ev)}`).join("\n")}

### Examples

${EXAMPLES(e)
  .map((raw) => {
    const s = describeSpec(raw, e);
    return `- \`#cf-cron: ${raw}\` — ${cf.describe(s.cron, "en")} (${tzName(s)})`;
  })
  .join("\n")}

## Cron checker

${urlOf("en")}#checker checks one \`#cf-cron:\` line and lists its next runs. It runs in the browser, sends nothing and needs no sign-in. In browsers with WebMCP, the page offers it as the read-only tool \`check_cf_cron\`: pass the text after \`#cf-cron:\` (for example \`0 9 * * 1-5 timezone=Asia/Tokyo\`) and it returns whether the line is valid, what it means and the next run times in UTC.

## Dashboard

After "Sign in with GitHub" on the page, ${urlOf("en")}#schedules lists the signed-in user's schedules: each one's next run, last result, delay and last 20 runs, with "Run now" (sends \`workflow_dispatch\` as that user) and "Resync" (reads the workflow files again).

## gha-cron compared with GitHub's schedule: trigger

| ${e.compare.head.map((h) => mdText(h)).join(" | ")} |
| --- | --- | --- |
${e.compare.rows.map((r) => `| ${mdText(r[0])} | ${mdText(r[1], ev)} | ${mdText(r[3], ev)} |`).join("\n")}

${mdText(e.compare.sources, ev)}

## FAQ

${e.faq.items.map((q) => `### ${q.q}\n\n${q.a.map((p) => mdText(p, ev)).join("\n\n")}`).join("\n\n")}

## Links

- Install: ${SITE.installUrl}
- Source code: ${SITE.repoUrl}
- Agent skill: ${SITE.url}skill/SKILL.md
`,
);

// ---------------------------------------------------------------- agent skill + ARD manifest
write("skill/SKILL.md", read("site/src/SKILL.md").replace(/__SITE__/g, SITE.url).replace(/__INSTALL__/g, SITE.installUrl));
const ardHost = new URL(SITE.url).host;
write(
  "ard.json",
  JSON.stringify(
    {
      entries: [
        {
          identifier: `urn:air:${ardHost}:gha-cron:skill`,
          displayName: "gha-cron: run GitHub Actions cron on time",
          type: "application/agent-skills+md",
          url: `${SITE.url}skill/SKILL.md`,
          description: plain(e.meta.appDescription),
          representativeQueries: [
            "My GitHub Actions scheduled workflow runs late. How can I make it start on time?",
            "Run a GitHub Actions workflow every minute, on time",
            "Trigger workflow_dispatch on a cron schedule without a personal access token",
          ],
          capabilities: ["CronScheduleAuthoring", "WorkflowDispatchScheduling"],
          tags: ["github-actions", "cron", "workflow_dispatch", "cloudflare-workers", "github-app"],
          version: "1.0.0",
          updatedAt: `${SITE.updated}T00:00:00Z`,
        },
      ],
    },
    null,
    2,
  ) + "\n",
);

const sizes = Object.fromEntries(Object.entries(pages).map(([l, h]) => [l, `${(Buffer.byteLength(h) / 1024).toFixed(1)} KiB`]));
console.log("built", { pages: sizes, app: APP_URL, vendor: VENDOR_URL, sw: swVersion, cssKiB: (css.length / 1024).toFixed(1) });
if (!existsSync(join(DOCS, "icons/icon-192.png"))) console.log("note: run `node site/render-images.cjs` to render the PNG icons, OGP images and screenshots");
