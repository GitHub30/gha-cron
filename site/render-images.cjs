#!/usr/bin/env node
// Renders the site's PNG/JPEG images with Playwright (Chromium):
//   docs/icons/*.png                      app icons and favicons (from site/src/svg.mjs)
//   docs/og/<lang>.jpg                    1200×630 social preview images (text from site/i18n)
//   docs/og/github-repo.jpg               1280×640, the same in English, for the repository's "Social preview"
//                                         (Settings → General; GitHub takes it only as an upload there)
//   docs/screenshots/<lang>-wide.jpg      1280×800 and 750×1334 screenshots for the install dialog
//   docs/screenshots/<lang>-narrow.jpg
// Run `node site/build.mjs` first. The screenshots are taken from the built pages, so serve docs/
// at /gha-cron/ and pass that URL:   node site/render-images.cjs http://127.0.0.1:8800/gha-cron/
// The OG images load Noto Sans (subset to the text used) from Google Fonts. The PNG icons are recompressed
// losslessly with sharp when it can be loaded (worker/ installs it through wrangler); otherwise they stay as rendered.
// At the end the site is built again: the service worker records the SHA-256 of the icons it saves for offline use.
const { chromium } = require("playwright");
const { mkdirSync, readFileSync, writeFileSync } = require("node:fs");
const { execFileSync } = require("node:child_process");
const { join } = require("node:path");

const DOCS = join(__dirname, "..", "docs");
const out = (p) => {
  mkdirSync(join(DOCS, p, ".."), { recursive: true });
  return join(DOCS, p);
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const plain = (s) => String(s).replace(/`([^`]+)`/g, "$1").replace(/\*\*([^*]+)\*\*/g, "$1");
const FONTS = { ja: "Noto Sans JP", zh: "Noto Sans SC", ko: "Noto Sans KR" };

/** Lossless PNG recompression (Chromium writes fast, large PNGs). */
async function recompress(files) {
  let sharp;
  try {
    sharp = require(require.resolve("sharp", { paths: [__dirname, join(__dirname, "..", "worker")] }));
  } catch {
    console.log("sharp not found: the PNG icons are left as rendered (run npm install in worker/ to shrink them).");
    return;
  }
  for (const f of files) {
    const before = readFileSync(f);
    const after = await sharp(before).png({ compressionLevel: 9, adaptiveFiltering: true, effort: 10 }).toBuffer();
    if (after.length < before.length) writeFileSync(f, after);
  }
}

(async () => {
  const { LANGS, SITE } = await import("./config.mjs");
  const { logoSvg, LOGO_BODY, LOGO_GRADIENT } = await import("./src/svg.mjs");
  const T = {};
  for (const l of LANGS) T[l] = (await import(`./i18n/${l}.mjs`)).default;
  const base = process.argv[2];

  const browser = await chromium.launch();

  // ---- icons
  const icons = [
    ["icons/favicon-32.png", logoSvg({ size: 32 }), 32],
    ["icons/icon-192.png", logoSvg({ size: 192 }), 192],
    ["icons/icon-512.png", logoSvg({ size: 512 }), 512],
    ["icons/maskable-512.png", logoSvg({ size: 512, pad: 4, square: true }), 512], // clock inside the 80% safe zone
    ["icons/apple-touch-icon.png", logoSvg({ size: 180, pad: 3, square: true }), 180], // iOS rounds the corners itself
  ];
  for (const [file, svg, size] of icons) {
    const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    await page.setContent(`<!doctype html><html><body style="margin:0;background:transparent">${svg}</body></html>`);
    await page.screenshot({ path: out(file), omitBackground: true });
    await page.close();
  }
  await recompress(icons.map(([file]) => out(file)));

  // ---- OG images: 1200×630 for each language, and 1280×640 (GitHub's size) for the repository
  const ogImages = [...LANGS.map((l) => [l, `og/${l}.jpg`, 1200, 630]), ["en", "og/github-repo.jpg", 1280, 640]];
  for (const [l, file, width, height] of ogImages) {
    const t = T[l];
    // Keep the highlighted words and what follows them up to the next space on one line (准时运行, 時間どおりに).
    const title = esc(plain(t.hero.title)).replace(/\*([^*]+)\*([^\s*]*)/, '<span class="nw"><em>$1</em>$2</span>');
    const line = `#cf-cron: 0 9 * * 1-5 timezone=${t.tz}`;
    const host = SITE.url.replace(/^https:\/\//, "").replace(/\/$/, "");
    const texts = [plain(t.hero.title).replace(/\*/g, ""), t.hero.raceSlow, t.hero.raceFast, t.hero.eyebrow, "gha-cron", "schedule:", host].join("");
    const family = FONTS[l];
    const fontLink = family
      ? `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=${encodeURIComponent(family)}:wght@500;700;800&text=${encodeURIComponent(texts)}&display=block">`
      : "";
    const sans = `${family ? `"${family}", ` : ""}Inter, "Noto Sans", sans-serif`;
    const html = `<!doctype html><html lang="${t.htmlLang}"><head><meta charset="utf-8">${fontLink}<style>
      *{box-sizing:border-box}body{margin:0}
      .og{position:relative;width:${width}px;height:${height}px;overflow:hidden;padding:64px 72px;color:#fff;font-family:${sans};
        background:radial-gradient(60% 70% at 85% 10%,rgb(168 85 247/.55),transparent 70%),radial-gradient(50% 60% at 5% 100%,rgb(79 70 229/.6),transparent 70%),linear-gradient(135deg,#1e1b4b,#312e81 55%,#3b0764)}
      .brand{display:flex;align-items:center;gap:18px;font:800 40px/1 Inter,sans-serif;letter-spacing:-.01em}
      .brand svg{width:60px;height:60px}
      .eyebrow{margin-left:auto;padding:10px 18px;border:1px solid rgb(255 255 255/.25);border-radius:999px;font:600 22px/1 Inter,sans-serif;color:#e0e7ff}
      h1{margin:54px 0 0;font-size:${l === "en" || l === "vi" ? 76 : 70}px;line-height:1.12;font-weight:800;letter-spacing:${l === "en" || l === "vi" ? "-.025em" : "0"};max-width:1000px}
      h1{word-break:${l === "ja" ? "auto-phrase" : l === "ko" ? "keep-all" : "normal"}}.nw{white-space:nowrap}
      h1 em{font-style:normal;background:linear-gradient(95deg,#a5b4fc,#f0abfc);-webkit-background-clip:text;background-clip:text;color:transparent}
      .code{display:inline-block;margin-top:40px;padding:16px 24px;border-radius:14px;background:rgb(15 23 42/.75);border:1px solid rgb(255 255 255/.14);
        font:500 28px/1.2 "JetBrains Mono",monospace;color:#fde68a;box-shadow:inset 4px 0 0 #fbbf24}
      .race{position:absolute;left:72px;right:72px;bottom:56px;display:flex;gap:20px}
      .race div{flex:1;display:flex;align-items:center;justify-content:space-between;gap:16px;padding:18px 24px;border-radius:16px;background:rgb(255 255 255/.08);border:1px solid rgb(255 255 255/.16)}
      .race b{font:700 26px/1 "JetBrains Mono",monospace}
      .race span{font-size:26px;font-weight:700;white-space:nowrap}
      .slow b{color:#fcd34d}.fast b{color:#86efac}
      </style></head><body><div class="og">
      <div class="brand"><svg viewBox="0 0 32 32"><defs>${LOGO_GRADIENT}</defs>${LOGO_BODY}</svg>gha-cron<span class="eyebrow">${esc(t.hero.eyebrow)}</span></div>
      <h1>${title}</h1>
      <div class="code">${esc(line)}</div>
      <div class="race"><div class="slow"><b>schedule:</b><span>${esc(t.hero.raceSlow)}</span></div><div class="fast"><b>gha-cron</b><span>${esc(t.hero.raceFast)}</span></div></div>
      </div></body></html>`;
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    await page.setContent(html, { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts.ready);
    const fit = await page.evaluate(() => {
      const r = (s) => document.querySelector(s).getBoundingClientRect();
      return { titleBottom: r("h1").bottom, codeBottom: r(".code").bottom, raceTop: r(".race").top, overflow: [...document.querySelectorAll(".race span")].some((e) => e.scrollWidth > e.clientWidth) };
    });
    if (fit.codeBottom > fit.raceTop - 16 || fit.overflow) console.warn(`${file}: text does not fit`, fit);
    await page.screenshot({ path: out(file), type: "jpeg", quality: 90 });
    await page.close();
  }

  // ---- screenshots for the install dialog (from the served pages)
  if (base) {
    for (const l of LANGS) {
      const url = new URL(l === LANGS[0] ? "./" : `${l}/`, base).href;
      for (const [name, viewport, scale] of [
        ["wide", { width: 1280, height: 800 }, 1],
        ["narrow", { width: 375, height: 667 }, 2],
      ]) {
        const ctx = await browser.newContext({ viewport, deviceScaleFactor: scale, colorScheme: "light", locale: T[l].intl, timezoneId: T[l].tz, serviceWorkers: "block" });
        const page = await ctx.newPage();
        await page.goto(url, { waitUntil: "networkidle" });
        await page.evaluate(() => document.fonts.ready);
        // app.js renders the sections below the first screen in idle time after load ("settled" when done).
        await page.waitForFunction(() => document.documentElement.classList.contains("settled"), null, { timeout: 10000 });
        await page.waitForTimeout(200);
        await page.screenshot({ path: out(`screenshots/${l}-${name}.jpg`), type: "jpeg", quality: 82 });
        await ctx.close();
      }
    }
  } else {
    console.log("No URL given: skipped the screenshots. Serve docs/ at /gha-cron/ and pass its URL.");
  }

  await browser.close();
  console.log("rendered icons, OG images" + (base ? " and screenshots" : ""));
  execFileSync(process.execPath, [join(__dirname, "build.mjs")], { stdio: "inherit" });
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
