// Inline SVG used by the pages: one hidden sprite of <symbol>s, referenced with <use>.
// Only presentation attributes are used (no style=""), so the page CSP needs no 'unsafe-inline'.

const star = (points, fill) => `<polygon points="${points}" fill="${fill}"/>`;

/** 3:2 flags drawn on a 30×20 box. */
const FLAGS = {
  jp: `<rect width="30" height="20" fill="#fff"/><circle cx="15" cy="10" r="6" fill="#bc002d"/>`,
  us: (() => {
    let s = `<rect width="30" height="20" fill="#fff"/>`;
    const h = 20 / 13;
    for (let i = 0; i < 13; i += 2) s += `<rect y="${(i * h).toFixed(3)}" width="30" height="${h.toFixed(3)}" fill="#b22234"/>`;
    s += `<rect width="12" height="${(7 * h).toFixed(3)}" fill="#3c3b6e"/>`;
    for (let r = 0; r < 5; r++)
      for (let c = 0; c < 6; c++) {
        if (r % 2 === 1 && c === 5) continue;
        const x = 1.1 + c * 1.95 + (r % 2 ? 0.975 : 0);
        s += `<circle cx="${x.toFixed(2)}" cy="${(1.2 + r * 2.05).toFixed(2)}" r=".42" fill="#fff"/>`;
      }
    return s;
  })(),
  cn:
    `<rect width="30" height="20" fill="#de2910"/>` +
    star("5.00,2.00 5.67,4.07 7.85,4.07 6.09,5.35 6.76,7.43 5.00,6.15 3.24,7.43 3.91,5.35 2.15,4.07 4.33,4.07", "#ffde00") +
    star("9.14,2.51 9.62,1.97 9.25,1.34 9.91,1.63 10.39,1.08 10.33,1.80 11.00,2.09 10.29,2.25 10.22,2.97 9.85,2.35", "#ffde00") +
    star("11.01,4.14 11.66,3.82 11.56,3.10 12.07,3.62 12.72,3.30 12.38,3.95 12.88,4.47 12.17,4.34 11.83,4.99 11.73,4.27", "#ffde00") +
    star("11.04,6.73 11.76,6.70 11.96,6.00 12.21,6.68 12.94,6.66 12.37,7.10 12.62,7.79 12.01,7.38 11.44,7.83 11.64,7.13", "#ffde00") +
    star("9.22,8.38 9.90,8.63 10.35,8.06 10.32,8.79 11.00,9.05 10.30,9.24 10.26,9.96 9.87,9.36 9.16,9.55 9.62,8.98", "#ffde00"),
  kr: (() => {
    const theta = (Math.atan2(20, 30) * 180) / Math.PI; // the flag's diagonal, 33.69°
    // trigram: bars 5 long, 0.833 thick, 0.4167 apart; broken bars have a 0.4167 gap
    const bar = (y, broken) =>
      broken
        ? `<rect x="-2.5" y="${y - 0.417}" width="2.292" height=".833"/><rect x=".208" y="${y - 0.417}" width="2.292" height=".833"/>`
        : `<rect x="-2.5" y="${y - 0.417}" width="5" height=".833"/>`;
    const tri = (cx, cy, rot, pattern) =>
      `<g transform="translate(${cx} ${cy}) rotate(${rot.toFixed(2)})">${pattern.map((b, i) => bar((i - 1) * 1.25, b)).join("")}</g>`;
    const d = 9.17;
    const dx = d * Math.cos((theta * Math.PI) / 180);
    const dy = d * Math.sin((theta * Math.PI) / 180);
    const f = (n) => n.toFixed(2);
    return (
      `<rect width="30" height="20" fill="#fff"/>` +
      `<g transform="translate(15 10) rotate(${theta.toFixed(2)})"><circle r="5" fill="#0047a0"/><path d="M-5 0A5 5 0 0 1 5 0Z" fill="#cd2e3a"/>` +
      `<circle cx="-2.5" r="2.5" fill="#cd2e3a"/><circle cx="2.5" r="2.5" fill="#0047a0"/></g>` +
      `<g fill="#000">` +
      tri(f(15 - dx), f(10 - dy), theta + 90, [false, false, false]) + // geon ☰
      tri(f(15 + dx), f(10 + dy), theta + 90, [true, true, true]) + // gon ☷
      tri(f(15 + dx), f(10 - dy), 90 - theta, [true, false, true]) + // gam ☵
      tri(f(15 - dx), f(10 + dy), 90 - theta, [false, true, false]) + // ri ☲
      `</g>`
    );
  })(),
  vn:
    `<rect width="30" height="20" fill="#da251d"/>` +
    star("15.00,4.00 16.35,8.15 20.71,8.15 17.18,10.71 18.53,14.85 15.00,12.29 11.47,14.85 12.82,10.71 9.29,8.15 13.65,8.15", "#ff0"),
};

/** 24×24 stroke icons (drawn for this site). */
const ICONS = {
  github: {
    view: "0 0 16 16",
    body: `<path fill="currentColor" d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z"/>`,
  },
  sun: `<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/>`,
  moon: `<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>`,
  system: `<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>`,
  chevron: `<path d="m6 9 6 6 6-6"/>`,
  check: `<path d="M20 6 9 17l-5-5"/>`,
  clock: `<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>`,
  globe: `<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>`,
  shield: `<path d="M12 3 19 6v6c0 4.5-3 7.6-7 9-4-1.4-7-4.5-7-9V6z"/><path d="m9 12 2 2 4-4"/>`,
  pulse: `<path d="M3 12h4l3 7 4-14 3 7h4"/>`,
  copy: `<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h8"/>`,
  refresh: `<path d="M20 11a8 8 0 0 0-14.3-4.9L4 8M4 4v4h4M4 13a8 8 0 0 0 14.3 4.9L20 16M20 20v-4h-4"/>`,
  play: `<path d="M8 5v14l11-7z"/>`,
  external: `<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>`,
  download: `<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>`,
  arrow: `<path d="M5 12h14M13 6l6 6-6 6"/>`,
  logout: `<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 16l-4-4 4-4M6 12h10"/>`,
  alert: `<path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17h.01"/>`,
  file: `<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>`,
};

/** The logo: a gradient tile with a clock at 9:00. */
export const LOGO_BODY = `<rect width="32" height="32" rx="8" fill="url(#logo-g)"/><circle cx="16" cy="16" r="9" fill="none" stroke="#fff" stroke-width="2.4"/><path d="M16 10.5V16h-5" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><circle cx="16" cy="16" r="1.6" fill="#fff"/>`;
export const LOGO_GRADIENT = `<linearGradient id="logo-g" x1="0" y1="0" x2="32" y2="32" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#4f46e5"/><stop offset="1" stop-color="#9333ea"/></linearGradient>`;

/** A standalone logo file (favicon, app icons). `pad` leaves room for maskable icons. */
export function logoSvg({ size = 32, pad = 0, square = false } = {}) {
  const inner = 32 - pad * 2;
  const scale = inner / 32;
  const body = square
    ? `<rect width="32" height="32" fill="url(#logo-g)"/><g transform="translate(${pad} ${pad}) scale(${scale})">${LOGO_BODY.replace(/<rect[^>]*\/>/, "")}</g>`
    : LOGO_BODY;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 32 32"><defs>${LOGO_GRADIENT}</defs>${body}</svg>`;
}

export function sprite() {
  const flags = Object.entries(FLAGS)
    .map(([k, body]) => `<symbol id="flag-${k}" viewBox="0 0 30 20">${body}</symbol>`)
    .join("");
  const icons = Object.entries(ICONS)
    .map(([k, v]) =>
      typeof v === "string"
        ? `<symbol id="i-${k}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${v}</symbol>`
        : `<symbol id="i-${k}" viewBox="${v.view}">${v.body}</symbol>`,
    )
    .join("");
  return `<svg class="sprite" aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg"><defs>${LOGO_GRADIENT}</defs><symbol id="logo" viewBox="0 0 32 32">${LOGO_BODY}</symbol>${flags}${icons}</svg>`;
}

/** <svg><use></svg> for an icon; decorative unless a label is given. */
export const icon = (name, cls = "icon") => `<svg class="${cls}" aria-hidden="true" focusable="false"><use href="#i-${name}"/></svg>`;
export const flag = (code) => `<svg class="flag" aria-hidden="true" focusable="false" viewBox="0 0 30 20"><use href="#flag-${code}"/></svg>`;
export const logo = (cls = "logo") => `<svg class="${cls}" aria-hidden="true" focusable="false" viewBox="0 0 32 32"><use href="#logo"/></svg>`;
export const ICON_NAMES = Object.keys(ICONS);
